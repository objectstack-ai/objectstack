// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#27521 row 21 — the package sheet says why its write actions are
 * missing, confirms Disable, and calls the package a package.
 *
 * Pinned through the real `PackageDetailSheet`:
 *   (a) a read-only package states its reason above the actions: a
 *       project-scoped code package that it is loaded from code, a scope-less
 *       read-only one that it is read-only here, a platform package that it is
 *       part of the platform; a writable package states none;
 *   (b) Disable opens a confirm and sends nothing until it is confirmed;
 *       Cancel sends nothing; Confirm sends the one `PATCH …/disable`;
 *   (c) CONTROL: Enable on a disabled package runs at once, with no dialog;
 *   (d) the delete action is named for the package;
 *   (e) objectstack#44751 — the reason follows the row's served `source`: a
 *       marketplace install is told where it is updated and customized, never
 *       to change source code, and only a caller who can disable reads so,
 *       as only one who can uninstall it from the list is told to.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const access = vi.hoisted(() => ({ canManage: true }));
vi.mock('../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => access.canManage }));

import { PackageDetailSheet, type InstalledPackageRow } from './PackagesPage';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { t } from './i18n';
import { I18nProvider } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

// The zh catalogue is fetched on first use; loaded here so a zh render answers in zh.
await loadStudioCatalogue('zh');

const label = (key: string) => t(`engine.packages.detail.${key}`, 'en');
/** Whole sentences, one after the other: a space between two in English, none in Chinese. */
const sentences = (keys: readonly string[], language: 'en' | 'zh') =>
  keys.map((key) => t(`engine.packages.detail.${key}`, language)).join(language === 'zh' ? '' : ' ');

function row(
  writable: boolean,
  extra: { scope?: 'system' | 'cloud' | 'project'; enabled?: boolean; type?: string } = {},
): InstalledPackageRow {
  return {
    manifest: {
      id: 'com.acme.crm',
      name: 'Acme CRM',
      version: '1.0.0',
      type: extra.type ?? 'app',
      ...(extra.scope ? { scope: extra.scope } : {}),
    },
    enabled: extra.enabled ?? true,
    source: 'code',
    writable,
    // The disable door's verdict as the server serves it for a non-module
    // package (objectstack#28318): disableable exactly when writable.
    disableable: writable,
    // The uninstall door's verdict (objectstack#40333): a writable base's.
    uninstallable: writable,
  };
}

function respond(body: unknown, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (input: string) => {
    if (input.startsWith('/api/v1/meta/_drafts')) {
      return respond({ success: true, data: { drafts: [] } });
    }
    return respond({ success: true, data: {} });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  access.canManage = true;
  cleanup();
  vi.unstubAllGlobals();
});

async function renderSheet(pkg: InstalledPackageRow, language: 'en' | 'zh' = 'en', uninstallInList = false) {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <MemoryRouter>
        <PackageDetailSheet pkg={pkg} open onOpenChange={() => {}} onChanged={() => {}} uninstallInList={uninstallInList} />
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByTestId('pkg-scope');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** The lifecycle PATCHes the sheet sent: `enable` / `disable`. */
function lifecycleCalls(): string[] {
  return fetchMock.mock.calls
    .map(([url, init]) => ({ url: String(url), method: (init as RequestInit | undefined)?.method }))
    .filter((c) => c.method === 'PATCH' && /\/(enable|disable)$/.test(c.url))
    .map((c) => c.url.split('/').pop() as string);
}

describe('PackageDetailSheet — the read-only reason (objectstack#27521 row 21)', () => {
  it.each([
    ['a project-scoped code package', row(false, { scope: 'project' }), 'codeReadOnly'],
    ['a scope-less read-only package', row(false), 'readOnly'],
    ['a platform package', row(false, { scope: 'system' }), 'kernelReadOnly'],
  ])('(a) %s states why it offers no write action', async (_name, pkg, key) => {
    await renderSheet(pkg);
    expect(screen.getByTestId('pkg-detail-readonly-reason')).toHaveTextContent(label(key));
  });

  it('(a) CONTROL: a writable package states no read-only reason', async () => {
    await renderSheet(row(true));
    expect(screen.queryByTestId('pkg-detail-readonly-reason')).toBeNull();
  });
});

describe('PackageDetailSheet — the reason follows where the package came from (objectstack#44751)', () => {
  const reasonOf = async (
    source: InstalledPackageRow['source'],
    disableable: boolean,
    canManage: boolean,
    language: 'en' | 'zh',
    uninstallInList = false,
  ) => {
    access.canManage = canManage;
    // The same `project` scope on both sides: only `source` differs. Only a
    // module is served `disableable` on a read-only row.
    const type = disableable ? 'module' : 'app';
    await renderSheet({ ...row(false, { scope: 'project', type }), source, disableable }, language, uninstallInList);
    return screen.getByTestId('pkg-detail-readonly-reason').textContent;
  };

  it.each([
    ['marketplace', true, true, ['marketplaceModuleReadOnlyDisableable', 'marketplaceModuleUpgrade', 'marketplaceCustomize'], 'scope.readOnly'],
    ['marketplace', true, false, ['marketplaceModuleReadOnly', 'marketplaceModuleUpgrade', 'marketplaceCustomize'], 'scope.readOnly'],
    ['marketplace', false, true, ['marketplaceReadOnly', 'marketplaceUpgrade', 'marketplaceCustomize'], 'scope.readOnly'],
    ['code', true, true, ['codeReadOnlyDisableable'], 'scope.project'],
    ['code', true, false, ['codeReadOnly'], 'scope.project'],
    ['code', false, true, ['codeReadOnly'], 'scope.project'],
    ['authored', false, true, ['readOnly'], 'scope.readOnly'],
  ] as const)('(e) source %s, disableable %s, may manage %s reads %s', async (source, disableable, canManage, keys, scope) => {
    for (const language of ['en', 'zh'] as const) {
      expect(await reasonOf(source, disableable, canManage, language)).toBe(sentences(keys, language));
      expect(screen.getByTestId('pkg-scope').textContent).toBe(t(`engine.packages.${scope}`, language));
      cleanup();
    }
  });

  it.each([
    ['may', true, ['marketplaceReadOnly', 'marketplaceUpgrade', 'marketplaceCustomize', 'marketplaceUninstall']],
    ['may not', false, ['marketplaceReadOnly', 'marketplaceUpgrade', 'marketplaceCustomize']],
  ] as const)('(e) an app the list offers Uninstall on, to a caller who %s manage packages', async (_name, canManage, keys) => {
    for (const language of ['en', 'zh'] as const) {
      expect(await reasonOf('marketplace', false, canManage, language, true)).toBe(sentences(keys, language));
      cleanup();
    }
  });
});

describe('PackageDetailSheet — Disable is confirmed (objectstack#27521 row 21)', () => {
  it('(b) Disable opens a confirm and sends nothing; Cancel keeps it that way', async () => {
    await renderSheet(row(true));
    fireEvent.click(screen.getByRole('button', { name: label('disable') }));
    const dialog = await screen.findByTestId('pkg-detail-disable-dialog');
    expect(within(dialog).getByText(/Acme CRM/)).toBeTruthy();
    expect(lifecycleCalls()).toEqual([]);

    fireEvent.click(within(dialog).getByTestId('pkg-detail-disable-cancel'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByTestId('pkg-detail-disable-dialog')).toBeNull();
    expect(lifecycleCalls()).toEqual([]);
  });

  it('(b) Confirm sends the one disable', async () => {
    await renderSheet(row(true));
    fireEvent.click(screen.getByRole('button', { name: label('disable') }));
    fireEvent.click(within(await screen.findByTestId('pkg-detail-disable-dialog')).getByTestId('pkg-detail-disable-confirm'));
    await vi.waitFor(() => expect(lifecycleCalls()).toEqual(['disable']));
  });

  it('(c) CONTROL: Enable on a disabled package runs at once, with no dialog', async () => {
    await renderSheet(row(true, { enabled: false }));
    fireEvent.click(screen.getByRole('button', { name: label('enable') }));
    await vi.waitFor(() => expect(lifecycleCalls()).toEqual(['enable']));
    expect(screen.queryByTestId('pkg-detail-disable-dialog')).toBeNull();
  });

  it('(d) the delete action is named for the package', async () => {
    await renderSheet(row(true));
    expect(screen.getByRole('button', { name: label('deletePackage') })).toBeTruthy();
  });
});
