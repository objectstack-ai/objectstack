// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40333, ADR-0146 D3 merge questions 18, 20–22] The organization
// customization package's export, written by `GET /packages/:id/export`,
// installs through `POST /api/v1/marketplace/install-local` into the target
// deployment's own such package: its positions and permission sets written as
// items of that writable package, never registered as code, and an item the
// target package already holds that the body does not carry is kept.
//
// ## Why a real export
//
// The export writes no `type` and no `scope`, and carries its items beside
// the manifest keys. A hand-built body cannot prove that the install door's
// manifest judge accepts what the export door really writes (L2 N4 on #41683),
// so the body here is the source's own export, unchanged.
//
// ## What this file pins, over two showcase boots
//
//   1. source: the ensure door creates the package; a permission set and a
//      position are created into it; the type gate refuses a dashboard into
//      it (422 WRITABLE_PACKAGE_REQUIRED); the export carries the package's id
//      and namespace and both items;
//   2. target: a fresh showcase, with a position of its own already in its
//      ensured package, installs that export through install-local, 200; the
//      package row is writable, serves the types it takes and is not
//      uninstallable; both exported items are served from it; and the
//      target's own position, which the body does not carry, is kept.
//
// [#40333, ruling record 7882924148] A Setup copy of a permission set lands
// in this package, whatever it grants on. On the source, after the export
// above is read:
//
//   3. a set granting on the showcase's own object `showcase_project` is
//      created into the package; the clone door copies the app-shipped set
//      `showcase_manager` into the package, and copies that package set into
//      the package again, both naming it as `package` — each 200, served from
//      the package (each answered 409 outside the closure before);
//   4. a second export carries those sets, and a third boot, the CRM example,
//      where the showcase app is absent, installs it through install-local:
//      422 at the first set granting on a showcase object, pinned as
//      observed, not as a ruling on what it should be (see the last case).
//
// Boots fixture stacks of its own (the install-local plugin mounted on each
// target), so it stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootShowcase } from './showcase-boot.js';

const ORG = 'com.objectstack.organization-customization';
const ROUTE = '/marketplace/install-local';
const SET = 'org_probe_sales_read';
const POSITION = 'org_probe_sales_rep';
const TARGET_OWN = 'org_probe_target_own';
/** [#40333] A set created into the package that grants on the showcase's own object. */
const APP_GRANT_SET = 'org_probe_app_grant';
/** The showcase ships it (`src/security/permission-sets.ts`); the copy's names. */
const APP_SHIPPED_SET = 'showcase_manager';
const COPY_OF_APP_SHIPPED = 'org_probe_copy_of_manager';
const COPY_OF_PACKAGE_SET = 'org_probe_copy_of_app_grant';

type Answer = { status: number; body: any };

async function call(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** The console editor's create: the item's draft in the package, then its own publish. */
async function createInOrg(stack: VerifyStack, token: string, type: string, name: string, body: Record<string, unknown>) {
  const pkg = encodeURIComponent(ORG);
  const draft = await call(stack, token, 'PUT', `/meta/${type}/${name}?mode=draft&package=${pkg}`, body);
  expect(draft.status, `draft ${type}/${name}: ${JSON.stringify(draft.body)}`).toBe(200);
  const live = await call(stack, token, 'POST', `/meta/${type}/${name}/publish?package=${pkg}`, {});
  expect(live.status, `publish ${type}/${name}: ${JSON.stringify(live.body)}`).toBe(200);
}

/** The package an item is served from, as the item read says it. */
const servedPackageOf = (answer: Answer): unknown =>
  answer.body?.data?._packageId ?? answer.body?.data?.packageId ?? answer.body?._packageId;

describe('dogfood: the organization customization package\'s export installs into the target\'s own package', () => {
  let storageDir: string;
  let ensured: Answer;
  let wrongType: Answer;
  let exported: Answer;
  let targetEnsured: Answer;
  let installed: Answer;
  let targetRow: Answer;
  let targetSet: Answer;
  let targetPosition: Answer;
  let targetOwn: Answer;
  let copyOfAppShipped: Answer;
  let copyOfPackageSet: Answer;
  let servedCopyOfAppShipped: Answer;
  let servedCopyOfPackageSet: Answer;
  let exportedWithAppGrants: Answer;
  let appAbsentEnsured: Answer;
  let appAbsentInstalled: Answer;
  let appAbsentSet: Answer;
  let appAbsentCopy: Answer;
  let appAbsentDir: string;

  beforeAll(async () => {
    const source = await bootShowcase();
    try {
      const token = await source.signIn();
      ensured = await call(source, token, 'POST', '/packages/ensure-organization-customization', {});
      await createInOrg(source, token, 'permission', SET, { name: SET, label: 'Org probe sales read', objects: {} });
      await createInOrg(source, token, 'position', POSITION, { name: POSITION, label: 'Org probe sales rep', permissionSets: [SET] });
      wrongType = await call(source, token, 'PUT', `/meta/dashboard/org_probe_board?mode=draft&package=${encodeURIComponent(ORG)}`,
        { name: 'org_probe_board', label: 'Org probe board', columns: 12, widgets: [] });
      exported = await call(source, token, 'GET', `/packages/${ORG}/export`);

      // [#40333] After the first export, so what it carries is unchanged.
      await createInOrg(source, token, 'permission', APP_GRANT_SET, {
        name: APP_GRANT_SET, label: 'Org probe app grant', objects: { showcase_project: { allowRead: true } },
      });
      copyOfAppShipped = await call(source, token, 'POST', `/security/permission-sets/${APP_SHIPPED_SET}/clone`,
        { name: COPY_OF_APP_SHIPPED, label: 'Org probe copy of manager', package: ORG });
      copyOfPackageSet = await call(source, token, 'POST', `/security/permission-sets/${APP_GRANT_SET}/clone`,
        { name: COPY_OF_PACKAGE_SET, label: 'Org probe copy of app grant', package: ORG });
      servedCopyOfAppShipped = await call(source, token, 'GET', `/meta/permission/${COPY_OF_APP_SHIPPED}`);
      servedCopyOfPackageSet = await call(source, token, 'GET', `/meta/permission/${COPY_OF_PACKAGE_SET}`);
      exportedWithAppGrants = await call(source, token, 'GET', `/packages/${ORG}/export`);
    } finally {
      await source.stop();
    }

    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-org-customization-reinstall-'));
    const target = await bootShowcase({
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    try {
      const token = await target.signIn();
      targetEnsured = await call(target, token, 'POST', '/packages/ensure-organization-customization', {});
      await createInOrg(target, token, 'position', TARGET_OWN, { name: TARGET_OWN, label: 'Target own position' });
      installed = await call(target, token, 'POST', ROUTE, { manifest: exported.body?.data });
      targetRow = await call(target, token, 'GET', `/packages/${ORG}`);
      targetSet = await call(target, token, 'GET', `/meta/permission/${SET}`);
      targetPosition = await call(target, token, 'GET', `/meta/position/${POSITION}`);
      targetOwn = await call(target, token, 'GET', `/meta/position/${TARGET_OWN}`);
    } finally {
      await target.stop();
    }

    // [#40333] A deployment where the showcase app is absent: the CRM example.
    appAbsentDir = mkdtempSync(join(tmpdir(), 'dogfood-org-customization-app-absent-'));
    const appAbsent = await bootStack(crmStack as never, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: appAbsentDir })],
    });
    try {
      const token = await appAbsent.signIn();
      appAbsentEnsured = await call(appAbsent, token, 'POST', '/packages/ensure-organization-customization', {});
      appAbsentInstalled = await call(appAbsent, token, 'POST', ROUTE, { manifest: exportedWithAppGrants.body?.data });
      appAbsentSet = await call(appAbsent, token, 'GET', `/meta/permission/${APP_GRANT_SET}`);
      appAbsentCopy = await call(appAbsent, token, 'GET', `/meta/permission/${COPY_OF_APP_SHIPPED}`);
    } finally {
      await appAbsent.stop();
    }
  }, 900_000);

  afterAll(() => {
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
    if (appAbsentDir) rmSync(appAbsentDir, { recursive: true, force: true });
  });

  it('source: the ensure door creates the package, and the type gate refuses a dashboard into it', () => {
    expect(ensured.status, JSON.stringify(ensured.body)).toBe(201);
    expect(wrongType.status, JSON.stringify(wrongType.body)).toBe(422);
    // The `/meta` door answers its refusal's code at the top level of the body.
    expect(wrongType.body?.code ?? wrongType.body?.error?.code, JSON.stringify(wrongType.body)).toBe('WRITABLE_PACKAGE_REQUIRED');
    expect(JSON.stringify(wrongType.body)).toContain('takes positions and permission sets only');
  });

  it('source: the export carries the package\'s id and namespace, no type, and both items', () => {
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);
    const manifest = exported.body?.data;
    expect(manifest?.id).toBe(ORG);
    expect(manifest?.namespace).toBe('org_customization');
    expect(manifest?.type).toBeUndefined();
    expect((manifest?.permissions ?? []).map((p: any) => p.name)).toContain(SET);
    expect((manifest?.positions ?? []).map((p: any) => p.name)).toContain(POSITION);
  });

  it('target: install-local writes the export into the target\'s own package, 200, nothing as code', () => {
    expect(targetEnsured.status, JSON.stringify(targetEnsured.body)).toBe(201);
    expect(installed.status, JSON.stringify(installed.body)).toBe(200);
    expect(installed.body?.data?.organizationCustomization).toMatchObject({ packageId: ORG, created: false, writable: true });
    expect(installed.body?.data?.written).toEqual(expect.arrayContaining([
      { type: 'permission', name: SET },
      { type: 'position', name: POSITION },
    ]));
  });

  it('target: the package row stays writable, serves the types it takes, and is never uninstallable', () => {
    expect(targetRow.status, JSON.stringify(targetRow.body)).toBe(200);
    expect(targetRow.body?.data).toMatchObject({ writable: true, disableable: false, uninstallable: false });
    expect(targetRow.body?.data?.admittedTypes).toEqual(['position', 'permission']);
  });

  it('target: both exported items are served, and its own position the body did not carry is kept', () => {
    expect(targetSet.status, JSON.stringify(targetSet.body)).toBe(200);
    expect(targetPosition.status, JSON.stringify(targetPosition.body)).toBe(200);
    expect(targetOwn.status, JSON.stringify(targetOwn.body)).toBe(200);
    for (const answer of [targetSet, targetPosition, targetOwn]) {
      const served = servedPackageOf(answer);
      if (served !== undefined) expect(served).toBe(ORG);
    }
  });

  it('[#40333] source: a copy of an app-shipped set, and of a package set granting on an app object, each land in the package', () => {
    for (const [answer, name] of [[copyOfAppShipped, COPY_OF_APP_SHIPPED], [copyOfPackageSet, COPY_OF_PACKAGE_SET]] as const) {
      expect(answer.status, `${name}: ${JSON.stringify(answer.body)}`).toBe(200);
      expect(answer.body?.data?.package, name).toBe(ORG);
    }
    expect(copyOfPackageSet.body?.data?.permissionSet?.objects).toHaveProperty('showcase_project');
    for (const [answer, name] of [[servedCopyOfAppShipped, COPY_OF_APP_SHIPPED], [servedCopyOfPackageSet, COPY_OF_PACKAGE_SET]] as const) {
      expect(answer.status, `${name}: ${JSON.stringify(answer.body)}`).toBe(200);
      const served = servedPackageOf(answer);
      if (served !== undefined) expect(served, name).toBe(ORG);
    }
    expect(exportedWithAppGrants.status, JSON.stringify(exportedWithAppGrants.body)).toBe(200);
    expect((exportedWithAppGrants.body?.data?.permissions ?? []).map((p: any) => p.name)).toEqual(
      expect.arrayContaining([APP_GRANT_SET, COPY_OF_APP_SHIPPED, COPY_OF_PACKAGE_SET]));
  });

  // Observed, and pinned as observed (not a ruling on what it should be):
  // the install door judges each set as a save does, and a grant on an object
  // no package registers there is refused. So the install stops at the first
  // set granting on the showcase's object, 422 INVALID_METADATA; the items
  // written before it stay published, and the rest, the position among them,
  // are not written. The copies' own save is told their grants are inherited
  // (`inheritedGrantObjects`); an install of their export is not.
  it('[#40333] app absent: the export holding sets that grant on the showcase\'s objects stops at the first such set, 422', () => {
    expect(appAbsentEnsured.status, JSON.stringify(appAbsentEnsured.body)).toBe(201);
    expect(appAbsentInstalled.status, JSON.stringify(appAbsentInstalled.body)).toBe(422);
    expect(appAbsentInstalled.body?.error?.code).toBe('INVALID_METADATA');
    const details = appAbsentInstalled.body?.error?.details;
    expect(details?.failed).toMatchObject({ type: 'permission', name: APP_GRANT_SET });
    expect(details?.written).toEqual(expect.arrayContaining([{ type: 'permission', name: SET }]));
    expect(details?.notWritten).toEqual(expect.arrayContaining([
      { type: 'permission', name: COPY_OF_APP_SHIPPED },
      { type: 'permission', name: COPY_OF_PACKAGE_SET },
      { type: 'position', name: POSITION },
    ]));
    expect(appAbsentSet.status, JSON.stringify(appAbsentSet.body)).toBe(404);
    expect(appAbsentCopy.status, JSON.stringify(appAbsentCopy.body)).toBe(404);
  });
});
