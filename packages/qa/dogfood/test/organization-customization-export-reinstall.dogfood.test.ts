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
// Boots fixture stacks of its own (the install-local plugin mounted on the
// target), so it stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootShowcase } from './showcase-boot.js';

const ORG = 'com.objectstack.organization-customization';
const ROUTE = '/marketplace/install-local';
const SET = 'org_probe_sales_read';
const POSITION = 'org_probe_sales_rep';
const TARGET_OWN = 'org_probe_target_own';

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
  }, 600_000);

  afterAll(() => {
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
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
});
