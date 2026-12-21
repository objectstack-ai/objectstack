// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#13157 — the package sheet offers no write action on a package its
 * own Scope badge draws read-only.
 *
 * Measured on HotCRM: the sheet badged the package "Read-only · code" and
 * still offered Edit, Publish, Revert, Disable, Duplicate and Delete app, each
 * of which the server refuses on a read-only package. The sheet used to gate
 * its actions on `manifest.scope` being system / cloud, a second rule beside
 * the badge's; a project-scoped or scope-less code package, or a marketplace
 * install, passed it.
 *
 * Pinned here through the real `PackageDetailSheet`:
 *   (a) a read-only package (`writable: false`, whatever its scope) offers
 *       neither Disable nor Delete app; the read (View info) stays;
 *   (b) CONTROL: a writable package offers both, as before;
 *   (c) objectstack#37401 — Edit, Publish, Revert, Duplicate and Export left
 *       the sheet with the Packages page's development face, so no package
 *       offers them here, writable or not.
 * A row with no boolean verdict is never treated as writable, as the badge
 * draws it. Enable is not refused on a read-only package, so a disabled one
 * still offers it.
 *
 * objectstack#41133 — the verdicts are facts of the package, the same for
 * every caller, and every package write door requires `manage_metadata`. An
 * organization admin who holds `setup.access` without it can open the sheet
 * and was offered Disable and Delete, each answering 403. Pinned in its own
 * block: the sheet offers Disable, Enable and Delete only to a
 * `manage_metadata` holder, and says why when it withholds one.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

import { PackageDetailSheet, type InstalledPackageRow } from './PackagesPage';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';
import { t } from './i18n';
// Pay the source's dynamic `@objectstack/lint` and `@objectstack/metadata-core` loads during collection,
// never inside a clocked case.
import '@objectstack/lint';
import '@objectstack/metadata-core';

const label = (key: string) => t(`engine.packages.detail.${key}`, 'en');

/** Every write action the sheet offers on a writable package. */
const WRITES = ['disable', 'deletePackage'];
/** The read actions, offered on every package. */
const READS = ['viewInfo'];
/**
 * objectstack#37401 — the development face's actions, retired from the sheet:
 * Studio's 「⋯」 menu (Edit, Duplicate), its 概览 header and Publish history
 * (Export, the revert) and its top bar (Publish) hold them.
 */
const RETIRED = ['edit', 'publish', 'revert', 'duplicate', 'export'];

function row(
  writable: unknown,
  extra: { scope?: 'system' | 'cloud' | 'project'; enabled?: boolean } = {},
): InstalledPackageRow {
  return {
    manifest: {
      id: 'com.acme.crm',
      name: 'Acme CRM',
      version: '1.0.0',
      type: 'app',
      ...(extra.scope ? { scope: extra.scope } : {}),
    },
    enabled: extra.enabled ?? true,
    source: 'code',
    writable: writable as boolean,
    // The disable door's verdict as the server serves it for a non-module
    // package (objectstack#28318): disableable exactly when writable.
    disableable: writable === true,
    // The uninstall door's verdict (objectstack#40333): a writable base's.
    uninstallable: writable === true,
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

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.startsWith('/api/v1/meta/_drafts')) {
        return respond({ success: true, data: { drafts: [] } });
      }
      return respond({ success: true, data: {} });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderSheet(pkg: InstalledPackageRow) {
  render(
    <MemoryRouter>
      <PackageDetailSheet pkg={pkg} open onOpenChange={() => {}} onChanged={() => {}} />
    </MemoryRouter>,
  );
  await screen.findByTestId('pkg-scope');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** Which of the given actions the sheet offers, by their button names. */
function offered(keys: string[]): string[] {
  return keys.filter((k) => screen.queryByRole('button', { name: label(k) }) !== null);
}

describe('PackageDetailSheet offers write actions only on a writable package (objectui#13157)', () => {
  it('(a) a read-only project-scoped code package (badged "Read-only · code") offers no write action', async () => {
    await renderSheet(row(false, { scope: 'project' }));
    expect(screen.getByTestId('pkg-scope')).toHaveTextContent(t('engine.packages.scope.project', 'en'));
    expect(offered(WRITES)).toEqual([]);
    expect(offered(READS)).toEqual(READS);
  });

  it('(a) a read-only scope-less package (a marketplace install or a bare code package) offers no write action', async () => {
    await renderSheet(row(false));
    expect(screen.getByTestId('pkg-scope')).toHaveTextContent(t('engine.packages.scope.readOnly', 'en'));
    expect(offered(WRITES)).toEqual([]);
    expect(offered(READS)).toEqual(READS);
  });

  it('(a) a system package offers no write action', async () => {
    await renderSheet(row(false, { scope: 'system' }));
    expect(offered(WRITES)).toEqual([]);
  });

  it('(b) CONTROL: a writable package offers every write action, as before', async () => {
    await renderSheet(row(true));
    expect(screen.getByTestId('pkg-scope')).toHaveTextContent(t('engine.packages.scope.writable', 'en'));
    expect(offered(WRITES)).toEqual(WRITES);
    expect(offered(READS)).toEqual(READS);
  });

  it('(b) CONTROL: a writable project-scoped base offers every write action', async () => {
    await renderSheet(row(true, { scope: 'project' }));
    expect(offered(WRITES)).toEqual(WRITES);
  });

  it('(c) no package offers the retired development face’s actions (objectstack#37401)', async () => {
    await renderSheet(row(true, { scope: 'project' }));
    expect(offered(RETIRED)).toEqual([]);
    expect(screen.queryByTestId('pkg-detail-dup-form')).toBeNull();
    cleanup();
    await renderSheet(row(false, { scope: 'project' }));
    expect(offered(RETIRED)).toEqual([]);
  });

  it('a row with no boolean verdict is never treated as writable', async () => {
    render(
      <MemoryRouter>
        <PackageDetailSheet pkg={row(undefined)} open onOpenChange={() => {}} onChanged={() => {}} />
      </MemoryRouter>,
    );
    await screen.findByTestId('pkg-scope-unknown');
    expect(offered(WRITES)).toEqual([]);
  });

  it('a disabled read-only package still offers Enable, which the server does not refuse', async () => {
    await renderSheet(row(false, { scope: 'project', enabled: false }));
    expect(screen.getByRole('button', { name: label('enable') })).toBeInTheDocument();
    expect(offered(WRITES)).toEqual([]);
  });

  it('a platform-fixed package (writable, neither disableable nor uninstallable: objectstack#40333) carries the mark and offers neither Disable nor Delete', async () => {
    await renderSheet({ ...row(true), disableable: false, uninstallable: false });
    expect(screen.getByTestId('pkg-platform-fixed')).toHaveTextContent(t('engine.packages.platformFixed', 'en'));
    expect(screen.getByTestId('pkg-detail-platform-fixed-reason')).toHaveTextContent(
      t('engine.packages.platformFixedHint', 'en'),
    );
    expect(offered(WRITES)).toEqual([]);
    expect(offered(READS)).toEqual(READS);
  });

  it('CONTROL: a writable package that is disableable carries no platform-fixed mark', async () => {
    await renderSheet(row(true));
    expect(screen.queryByTestId('pkg-platform-fixed')).toBeNull();
    expect(screen.queryByTestId('pkg-detail-platform-fixed-reason')).toBeNull();
  });

  it('a writable package served without an uninstallable verdict is offered no Delete: the verdict is never derived from writable', async () => {
    const { uninstallable: _dropped, ...rest } = row(true);
    await renderSheet(rest);
    expect(offered(WRITES)).toEqual(['disable']);
    expect(screen.queryByTestId('pkg-platform-fixed')).toBeNull();
  });
});

/** A `/me/permissions` answer holding exactly `held`. */
function answer(held: string[]): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    systemPermissions: held,
    objects: {},
    fields: {},
  } as MePermissionsAuthenticatedResponse;
}

/** The shipped `organization_admin` set: Setup, and no `manage_metadata`. */
const ORG_ADMIN = answer(['manage_org_users', 'setup.access', 'setup.write', 'manage_mailboxes', 'manage_connector_connections']);
const METADATA_ADMIN = answer(['setup.access', 'manage_metadata']);

async function renderSheetAs(perms: MePermissionsAuthenticatedResponse, pkg: InstalledPackageRow) {
  render(
    <MePermissionsProvider initialPermissions={perms}>
      <MemoryRouter>
        <PackageDetailSheet pkg={pkg} open onOpenChange={() => {}} onChanged={() => {}} />
      </MemoryRouter>
    </MePermissionsProvider>,
  );
  await screen.findByTestId('pkg-scope');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('PackageDetailSheet offers a lifecycle action only to a manage_metadata holder (objectstack#41133)', () => {
  const capabilityReason = () => screen.queryByTestId('pkg-detail-capability-reason');

  it('an organization admin without manage_metadata is offered neither Disable nor Delete on a writable package, and is told why', async () => {
    await renderSheetAs(ORG_ADMIN, row(true));
    // The package itself allows both: its badge still reads Writable.
    expect(screen.getByTestId('pkg-scope')).toHaveTextContent(t('engine.packages.scope.writable', 'en'));
    expect(offered(WRITES)).toEqual([]);
    expect(offered(READS)).toEqual(READS);
    expect(capabilityReason()).toHaveTextContent(t('engine.packages.noCapability', 'en'));
  });

  it('the same caller is not offered Enable on a disabled package', async () => {
    await renderSheetAs(ORG_ADMIN, row(false, { scope: 'project', enabled: false }));
    expect(screen.queryByRole('button', { name: label('enable') })).toBeNull();
    expect(capabilityReason()).toHaveTextContent(t('engine.packages.noCapability', 'en'));
  });

  it('a module the package lets be disabled is not said to be one this caller can disable', async () => {
    const module: InstalledPackageRow = { ...row(false), disableable: true };
    await renderSheetAs(ORG_ADMIN, module);
    expect(offered(WRITES)).toEqual([]);
    expect(screen.getByTestId('pkg-detail-readonly-reason')).toHaveTextContent(label('readOnly'));
    expect(capabilityReason()).not.toBeNull();
    cleanup();

    // CONTROL: a holder is offered Disable there, and told so.
    await renderSheetAs(METADATA_ADMIN, module);
    expect(offered(WRITES)).toEqual(['disable']);
    expect(screen.getByTestId('pkg-detail-readonly-reason')).toHaveTextContent(label('readOnlyDisableable'));
    expect(capabilityReason()).toBeNull();
  });

  it('where the package allows nothing, the read-only reason stands alone: no capability line', async () => {
    await renderSheetAs(ORG_ADMIN, row(false));
    expect(offered(WRITES)).toEqual([]);
    expect(screen.getByTestId('pkg-detail-readonly-reason')).toBeInTheDocument();
    expect(capabilityReason()).toBeNull();
  });

  it('CONTROL: a manage_metadata holder is offered every write action, with no capability line', async () => {
    await renderSheetAs(METADATA_ADMIN, row(true));
    expect(offered(WRITES)).toEqual(WRITES);
    expect(capabilityReason()).toBeNull();
    cleanup();
    await renderSheetAs(METADATA_ADMIN, row(false, { scope: 'project', enabled: false }));
    expect(screen.getByRole('button', { name: label('enable') })).toBeInTheDocument();
    expect(capabilityReason()).toBeNull();
  });
});
