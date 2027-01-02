// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An install that leaves a unique rule off says so (objectstack#47640): the
 * install answer's `advisories` of rule `unique-rule-not-in-force`, drawn as a
 * caution in the result of the package page and of the catalog page's org
 * install. The import result of Setup → Packages is pinned beside that page.
 *
 * `installLocal` is the REAL client over one stubbed `fetch`, and the real
 * `marketplace` catalogues are merged into the real packs, so each case reads
 * the sentence an administrator reads.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_desk' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  useAuth: () => ({ activeOrganization: { id: 'org_1' } }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));

vi.mock('../marketplaceApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listMarketplacePackages: async () => ({ items: [] }),
  listOrgPackages: async () => ({ connected: true, items: [{ id: 'pkg_desk', manifest_id: 'com.acme.desk', display_name: 'Front Desk', visibility: 'org', latest_version: '1.1.0' }] }),
  listInstalledPackages: async () => ({ connected: true, items: [] }),
}));

import { ActiveOrganizationStorage } from '@object-ui/auth';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
import { MarketplacePage } from '../MarketplacePage';
// The pages reach this lazily; warmed here so its first load is paid at import, not inside a test's bounded wait.
import '@objectstack/formula/eval-permissions';

const INSTALL_PATH = '/api/v1/marketplace/install-local';
const SERVER_ENGLISH = 'is declared unique, and the rule is not in force';
const off = (path: string) => ({ rule: 'unique-rule-not-in-force', severity: 'warning', where: 'object "desk_visitor"', path, message: `SERVER ${SERVER_ENGLISH}`, hint: 'run "os migrate apply"' });
const PHONE = off('objects.desk_visitor.fields.phone');
const BADGE = off('objects.desk_visitor.fields.badge_no');
const SLOT = off('objects.desk_booking.indexes');
const OTHER = { rule: 'agent-without-ai-service', severity: 'warning', path: 'objects.desk_visitor.fields.phone', message: 'No AI service here.' };
const ANSWER = { manifestId: 'com.acme.desk', version: '1.1.0', versionId: 'ver_2', installedAt: '2027-01-02T00:00:00Z' };
const MANAGED = { ...ANSWER, upgradedFrom: '1.0.0', hotLoaded: true };
const COPY = { ...ANSWER, installMode: 'unmanaged', installedFrom: { packageId: 'com.acme.desk' }, targetPackageId: 'com.acme.desk-copy', namespace: 'desk', copiedCount: 1, copied: [], strippedLocks: [] };

/** The served definitions, labelled for the reader. */
const LABELS = {
  en: { visitor: 'Visitor', phone: 'Mobile phone', badge: 'Badge number', booking: 'Booking' },
  zh: { visitor: '访客', phone: '手机号', badge: '胸牌号', booking: '会议室预订' },
};
const served = (l: (typeof LABELS)['en']) => [
  { name: 'desk_visitor', label: l.visitor, fields: { phone: { label: l.phone }, badge_no: { label: l.badge } } },
  { name: 'desk_booking', label: l.booking, fields: {} },
];

const answer = (status: number, body: unknown) => ({
  ok: status < 300, status, statusText: '', headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body, text: async () => JSON.stringify(body),
});

async function open(page: 'package' | 'catalog', lang: 'en' | 'zh', data: Record<string, unknown>, objects: unknown[] = served(LABELS[lang])) {
  resetRuntimeConfigForTesting();
  ActiveOrganizationStorage.set('org_1');
  const manifest = { id: 'com.acme.desk', version: '1.1.0', type: 'app', installModes: [data.installMode ?? 'managed'] };
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: '', singleEnvironment: true, defaultEnvironmentId: 'env_1',
        features: { installLocal: true, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === INSTALL_PATH) return answer(200, { success: true, data: method === 'POST' ? data : { items: [], total: 0 } });
    if (path === '/api/v1/marketplace/packages/pkg_desk/versions/latest/manifest') {
      return answer(200, { success: true, data: { manifest, version: '1.1.0', version_id: 'ver_2' } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_desk') {
      return answer(200, { success: true, data: {
        package: { id: 'pkg_desk', manifest_id: 'com.acme.desk', display_name: 'Front Desk', latest_version: { id: 'ver_2', version: '1.1.0' } },
        versions: [{ id: 'ver_2', version: '1.1.0' }],
      } });
    }
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
  await initRuntimeConfig();
  render(
    <I18nProvider config={{ defaultLanguage: lang, detectBrowserLanguage: false }}>
      <MetadataCtx.Provider value={{ objects } as never}>
        <MemoryRouter>{page === 'package' ? <MarketplacePackagePage /> : <MarketplacePage />}</MemoryRouter>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  const install = { name: lang === 'zh' ? /^安装/ : /^Install/ };
  if (page === 'catalog') {
    fireEvent.click(within(await screen.findByTestId('org-card-com.acme.desk')).getByRole('button', install));
  } else {
    const button = await screen.findByRole('button', install);
    await act(async () => {});
    fireEvent.click(button);
    fireEvent.click(await screen.findByTestId('install-preview-confirm'));
  }
}

/** The note's paragraphs around its list, and the list. */
async function note() {
  const el = await screen.findByTestId('unique-rules-not-in-force');
  expect(el).not.toHaveTextContent(SERVER_ENGLISH);
  return {
    rules: within(el).getAllByRole('listitem').map((li) => li.textContent),
    text: [...el.querySelectorAll('p')].map((p) => p.textContent),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the package page says which unique rules an install left off', () => {
  it('en: each by its labels, a rule over several fields by its object; the way is to reinstall', async () => {
    await open('package', 'en', { ...MANAGED, advisories: [OTHER, PHONE, BADGE, SLOT] });
    expect(await note()).toEqual({
      rules: ['Visitor › Mobile phone', 'Visitor › Badge number', 'Booking (several fields together)'],
      text: [
        'The “Unique” setting is not in force yet, because existing records repeat a value:',
        'Repeated values can still be entered. Change or delete the repeated records, then choose “Reinstall” on this app’s Marketplace page.',
      ],
    });
  });

  it('zh: in the reader\'s words', async () => {
    await open('package', 'zh', { ...MANAGED, advisories: [PHONE, SLOT] });
    expect(await note()).toEqual({
      rules: ['访客 › 手机号', '会议室预订（多个字段组合）'],
      text: [
        '以下「唯一」设置尚未生效，因为已有记录存在重复值：',
        '目前仍可录入重复值。请先修改或删除重复的记录，再在应用市场中打开该应用，选择「重新安装」。',
      ],
    });
  });

  it.each([
    ['en', 'then open the object in App Studio, make any change'],
    ['zh', '再在应用搭建中打开该对象，改动任意一处'],
  ] as const)('%s: a copy refuses a second install, so its object is saved instead', async (lang, way) => {
    await open('package', lang, { ...COPY, advisories: [PHONE] });
    const { rules, text } = await note();
    expect(rules).toHaveLength(1);
    expect(text[1]).toContain(way);
  });

  it('an object nothing serves keeps its name', async () => {
    await open('package', 'en', { ...MANAGED, advisories: [PHONE] }, []);
    expect((await note()).rules).toEqual(['desk_visitor › phone']);
  });

  it.each([['managed', MANAGED], ['unmanaged', COPY]])('CONTROL: %s, every rule in force: no note', async (_mode, data) => {
    await open('package', 'en', { ...data, advisories: [OTHER] });
    await screen.findByText(/^(Installed|Copied) v1\.1\.0/);
    expect(screen.queryByTestId('unique-rules-not-in-force')).not.toBeInTheDocument();
  });
});

describe('the catalog page says it for an org install', () => {
  it.each([
    ['en', 'Visitor › Mobile phone', 'choose “Reinstall” on this app’s Marketplace page.'],
    ['zh', '访客 › 手机号', '选择「重新安装」。'],
  ] as const)('%s', async (lang, rule, way) => {
    await open('catalog', lang, { ...MANAGED, advisories: [PHONE] });
    const { rules, text } = await note();
    expect(rules).toEqual([rule]);
    expect(text[1]).toContain(way);
  });

  it('CONTROL: every rule in force: no note', async () => {
    await open('catalog', 'en', { ...MANAGED });
    await screen.findByText('Installed Front Desk');
    expect(screen.queryByTestId('unique-rules-not-in-force')).not.toBeInTheDocument();
  });
});
