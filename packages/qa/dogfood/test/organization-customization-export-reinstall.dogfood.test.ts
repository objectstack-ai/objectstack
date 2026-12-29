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
// The export writes the keys of the package's record, and carries its items beside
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
//   4. a second export carries those sets, and a copy of the platform's own
//      `member_default`, whose grants include objects of optional services
//      that neither target runs.
//
// [#42515, ruling record 7968260606] Installing that export is all or
// nothing. The numbers are the rows measured before the ruling (analysis on
// the card), when the install stopped at the first refused set and left the
// ones before it written:
//
//   5. app absent, a CRM example with no such package yet (row 1): one 422
//      lists every set granting on a showcase object with every object the
//      environment lacks, and no item is written; the same file again
//      (row 2) answers the same;
//   6. app absent, the named sets taken out of the file (row 4): 200, the
//      copy of the platform's set included;
//   7. app absent, a position name that people already hold, beside a grant
//      no platform set carries: both are listed, nothing is written;
//   8. app present, the export without the platform copy (row 7) and as
//      written (row 8): 200, every item served.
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
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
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
/** [#42515] The platform's own set; its copy grants on objects no plugin registers in either target. */
const PLATFORM_SET = 'member_default';
const COPY_OF_PLATFORM_SET = 'org_probe_copy_of_member';
/** [#42515] A position name an assignment already carries on the target. */
const HELD_POSITION = 'org_probe_held';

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

/** The file without the named items, as an administrator edits it by hand. */
function without(manifest: any, names: readonly string[]): any {
  const keep = (items: any[] | undefined) => (items ?? []).filter((item) => !names.includes(item.name));
  return { ...manifest, permissions: keep(manifest?.permissions), positions: keep(manifest?.positions) };
}

/** What the item read answers for each name. */
async function readStatuses(stack: VerifyStack, token: string, items: ReadonlyArray<readonly [string, string]>): Promise<Record<string, number>> {
  const statuses: Record<string, number> = {};
  for (const [type, name] of items) statuses[name] = (await call(stack, token, 'GET', `/meta/${type}/${name}`)).status;
  return statuses;
}

/** Every item of the second export. */
const ALL_ITEMS = [
  ['permission', SET], ['permission', APP_GRANT_SET], ['permission', COPY_OF_APP_SHIPPED],
  ['permission', COPY_OF_PACKAGE_SET], ['permission', COPY_OF_PLATFORM_SET], ['position', POSITION],
] as const;
const APP_GRANTING_SETS = [APP_GRANT_SET, COPY_OF_APP_SHIPPED, COPY_OF_PACKAGE_SET];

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
  let copyOfPlatformSet: Answer;
  let appPresentWithoutPlatformCopy: Answer;
  let appPresentAsWritten: Answer;
  let appPresentReads: Record<string, number>;
  let appAbsentFirst: Answer;
  let appAbsentPackage: Answer;
  let appAbsentAgain: Answer;
  let appAbsentReads: Record<string, number>;
  let appAbsentHeld: Answer;
  let appAbsentHeldReads: Record<string, number>;
  let appAbsentCorrected: Answer;
  let appAbsentCorrectedReads: Record<string, number>;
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
      copyOfPlatformSet = await call(source, token, 'POST', `/security/permission-sets/${PLATFORM_SET}/clone`,
        { name: COPY_OF_PLATFORM_SET, label: 'Org probe copy of member', package: ORG });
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

      // [#42515] Rows 7 and 8, after the reads above.
      const manifest = exportedWithAppGrants.body?.data;
      appPresentWithoutPlatformCopy = await call(target, token, 'POST', ROUTE, { manifest: without(manifest, [COPY_OF_PLATFORM_SET]) });
      appPresentAsWritten = await call(target, token, 'POST', ROUTE, { manifest });
      appPresentReads = await readStatuses(target, token, ALL_ITEMS);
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
      const manifest = exportedWithAppGrants.body?.data;
      // No ensure first: the package does not exist here yet.
      appAbsentFirst = await call(appAbsent, token, 'POST', ROUTE, { manifest });
      appAbsentPackage = await call(appAbsent, token, 'GET', `/packages/${ORG}`);
      appAbsentAgain = await call(appAbsent, token, 'POST', ROUTE, { manifest });
      appAbsentReads = await readStatuses(appAbsent, token, ALL_ITEMS);

      const ql = appAbsent.kernel.getService<IObjectQLEngine>('objectql');
      const system = { context: { isSystem: true } };
      const [user] = await ql.find('sys_user', { limit: 1, ...system });
      await ql.insert('sys_user_position', { user_id: user.id, position: HELD_POSITION }, system);
      const corrected = without(manifest, APP_GRANTING_SETS);
      appAbsentHeld = await call(appAbsent, token, 'POST', ROUTE, {
        manifest: {
          ...corrected,
          permissions: corrected.permissions.map((set: any) => (set.name === COPY_OF_PLATFORM_SET
            ? { ...set, objects: { ...set.objects, org_probe_gone: { allowRead: true } } } : set)),
          positions: [...corrected.positions, { name: HELD_POSITION, label: 'Org probe held' }],
        },
      });
      appAbsentHeldReads = await readStatuses(appAbsent, token, [...ALL_ITEMS, ['position', HELD_POSITION]]);

      appAbsentCorrected = await call(appAbsent, token, 'POST', ROUTE, { manifest: corrected });
      appAbsentCorrectedReads = await readStatuses(appAbsent, token, ALL_ITEMS);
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
    expect(JSON.stringify(wrongType.body)).toContain('takes positions, permission sets, views, object extensions and translations of Users and Organizations only');
  });

  it('source: the export carries the package\'s id and namespace, its type, and both items', () => {
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);
    const manifest = exported.body?.data;
    expect(manifest?.id).toBe(ORG);
    expect(manifest?.namespace).toBe('org_customization');
    expect(manifest?.type).toBe('module');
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
    expect(targetRow.body?.data?.admittedTypes).toEqual(['position', 'permission', 'view', 'object_extension', 'translation']);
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

  const refusedOf = (answer: Answer): any[] => answer.body?.error?.details?.refused ?? [];
  const everyRead = (status: number, items: ReadonlyArray<readonly [string, string]> = ALL_ITEMS) =>
    Object.fromEntries(items.map(([, name]) => [name, status]));

  it('[#42515] source: a copy of the platform\'s own set lands in the package, and grants on objects nothing registers here', () => {
    expect(copyOfPlatformSet.status, JSON.stringify(copyOfPlatformSet.body)).toBe(200);
    expect(copyOfPlatformSet.body?.data?.permissionSet?.objects).toHaveProperty('sys_comment');
    expect((exportedWithAppGrants.body?.data?.permissions ?? []).map((p: any) => p.name)).toContain(COPY_OF_PLATFORM_SET);
  });

  it('[#42515] app absent, row 1: one 422 lists every such set with every object missing here, and no item is written', () => {
    expect(appAbsentFirst.status, JSON.stringify(appAbsentFirst.body)).toBe(422);
    const { code, message, details } = appAbsentFirst.body?.error ?? {};
    expect(code).toBe('INVALID_METADATA');
    expect(Object.keys(details)).toEqual(['refused']);
    // Every one of them, and not the copy of the platform's set.
    expect(refusedOf(appAbsentFirst).map((r) => r.name).sort()).toEqual([...APP_GRANTING_SETS].sort());
    const sent = new Map<string, any>((exportedWithAppGrants.body?.data?.permissions ?? []).map((p: any) => [p.name, p]));
    for (const refused of refusedOf(appAbsentFirst)) {
      expect(refused, refused.name).toMatchObject({ type: 'permission', code: 'INVALID_METADATA' });
      const showcaseObjects = Object.keys(sent.get(refused.name).objects).filter((o) => o.startsWith('showcase_'));
      expect(showcaseObjects.length, refused.name).toBeGreaterThan(0);
      expect(refused.missingObjects, refused.name).toEqual(expect.arrayContaining(showcaseObjects));
      for (const text of [refused.name, ...refused.missingObjects]) expect(message).toContain(text);
    }
    expect(message).toMatch(/Install the app .*, or take the named permission sets, or their grants on those objects, out of the file/);
    // The missing objects are all the save door refuses in these sets.
    expect(message).not.toContain('Correct the');
    expect(appAbsentReads).toEqual(everyRead(404));
  });

  it('[#42515] app absent, rows 1 and 2: the package the first try created is empty and said so; the second try answers the same list', () => {
    expect(appAbsentFirst.body?.error?.message).toContain('No object extension, permission set, position, view or translation was written.');
    expect(appAbsentFirst.body?.error?.message).toContain('created and is empty');
    expect(appAbsentPackage.status, JSON.stringify(appAbsentPackage.body)).toBe(200);
    expect(appAbsentAgain.status, JSON.stringify(appAbsentAgain.body)).toBe(422);
    expect(refusedOf(appAbsentAgain)).toEqual(refusedOf(appAbsentFirst));
    expect(appAbsentAgain.body?.error?.message).toContain('Nothing was installed or written.');
  });

  it('[#42515] app absent: a held position name and a grant no platform set carries are listed together, and nothing is written', () => {
    expect(appAbsentHeld.status, JSON.stringify(appAbsentHeld.body)).toBe(422);
    expect(refusedOf(appAbsentHeld).map((r) => [r.type, r.name, r.code, r.missingObjects])).toEqual([
      // The platform's own missing objects are accepted; the one added by hand is not.
      ['permission', COPY_OF_PLATFORM_SET, 'INVALID_METADATA', ['org_probe_gone']],
      ['position', HELD_POSITION, 'RESOURCE_CONFLICT', undefined],
    ]);
    expect(appAbsentHeldReads).toEqual(everyRead(404, [...ALL_ITEMS, ['position', HELD_POSITION]]));
  });

  it('[#42515] app absent, row 4: the named sets taken out of the file, the rest installs, the platform copy included', () => {
    expect(appAbsentCorrected.status, JSON.stringify(appAbsentCorrected.body)).toBe(200);
    expect(appAbsentCorrected.body?.data?.writtenCount).toBe(3);
    expect(appAbsentCorrectedReads).toEqual({
      ...everyRead(200), ...Object.fromEntries(APP_GRANTING_SETS.map((name) => [name, 404])),
    });
  });

  it('[#42515] app present, rows 7 and 8: the export installs without the platform copy, and as written', () => {
    expect(appPresentWithoutPlatformCopy.status, JSON.stringify(appPresentWithoutPlatformCopy.body)).toBe(200);
    expect(appPresentWithoutPlatformCopy.body?.data?.writtenCount).toBe(5);
    expect(appPresentAsWritten.status, JSON.stringify(appPresentAsWritten.body)).toBe(200);
    expect(appPresentAsWritten.body?.data?.writtenCount).toBe(6);
    expect(appPresentReads).toEqual(everyRead(200));
  });
});
