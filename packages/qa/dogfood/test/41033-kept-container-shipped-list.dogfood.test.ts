// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — after a marketplace uninstall (`DELETE
// /api/v1/marketplace/install-local/:manifestId`), a list a kept view
// container holds under a name the app itself shipped answers in the same
// process what it answers after a restart (ruling A on #37500, record
// 7626610023: the uninstalling process answers what a restart answers).
//
// ## What was measured before the fix
//
// The uninstall already handed the kept container row back to the read-side
// hydrator, so the container itself, and a list the administrator added under
// a name of their own, read as after a restart. A list under a name the app
// shipped (the container's default list, one of the app's own named lists)
// did not: its registry entry was laid while the app was installed, wearing
// the app's envelope, and the registry's bare-key artifact fallback read that
// entry as the gone app's artifact, so the hydrator's reconcile skipped the
// name until the next restart (the unit pin's former `KNOWN GAP`,
// `packages/objectql/src/package-uninstall-lent-envelope-heal.test.ts`).
//
// ## What this file pins
//
//   1. PRECONDITION: before the uninstall the shipped list names are served as
//      the app's customization (boot-hydrated, as on a real deployment).
//   2. In the same process after the uninstall, the five reads (by name,
//      layered, `_env`, `?package=<gone app>`, list) of a shipped list name
//      equal the answers after a restart over the same data, and name no
//      package.
//   3. A reinstall in the same process answers what a restart with the app
//      installed answers.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { bootShowcase } from './showcase-boot.js';

const SYS = { context: { isSystem: true } } as any;
const ROUTE = '/marketplace/install-local';
const APP = 'com.qa.kept-container';
const OBJECT = 'qakeptc_item';
/** The container's named list the app ships, its default list, and the administrator's own list. */
const NAMED = `${OBJECT}.all_items`;
const DEFAULT = `${OBJECT}.default`;
const OWN = `${OBJECT}.admin_added`;
const SERVED_AS_APP = new RegExp(`^200 pkg=${APP.replaceAll('.', '\\.')} prov=package `);

const grid = (label: string) => ({ label, type: 'grid', data: { provider: 'object', object: OBJECT }, columns: [{ field: 'name' }] });

const INSTALL_BODY = {
  manifest: {
    id: APP, namespace: 'qakeptc', name: 'QA kept container', version: '1.0.0', type: 'app',
    engines: { protocol: `^${PROTOCOL_MAJOR}` },
    objects: [{ name: OBJECT, label: 'Item', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } }],
    views: [{ name: OBJECT, list: grid('Items (shipped)'), listViews: { all_items: grid('All items (shipped)') } }],
  },
};

type Answer = { status: number; body: any };
const json = async (res: Response): Promise<Answer> => ({ status: res.status, body: await res.json().catch(() => null) });

/** The facts of one read that say whose item it is: status, package, provenance, label. */
interface Reading {
  byName: string;
  layers: string;
  env: string;
  namingGoneApp: string;
  list: string;
}

describe('dogfood: after a marketplace uninstall, a kept view container\'s list under a name the app shipped answers what a restart answers', () => {
  let storageDir: string;
  let databaseFile: string;
  let stack: VerifyStack;
  let token: string;

  const api = async (method: string, path: string, body?: unknown): Promise<Answer> =>
    json(await stack.apiAs(token, method as any, path, body as any));

  const boot = async () => {
    stack = await bootShowcase({ databaseFile, extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })] });
    token = await stack.signIn();
  };

  const layContainerRow = () =>
    stack.kernel.getService<IDataEngine>('objectql').insert('sys_metadata', {
      type: 'view', name: OBJECT, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge',
      state: 'active', version: 1, metadata: JSON.stringify({
        name: OBJECT, list: grid('Items (ours)'), listViews: { all_items: grid('All items (ours)'), admin_added: grid('Admin added (ours)') },
      }),
    }, SYS);

  const whose = (a: Answer): string => {
    const b = a.body?.data ?? a.body;
    const item = b?.item ?? b;
    return a.status === 200
      ? `200 pkg=${item?._packageId ?? '-'} prov=${item?._provenance ?? '-'} label=${item?.label}`
      : `${a.status} ${a.body?.error?.code ?? a.body?.code ?? ''}`;
  };

  const read = async (name: string): Promise<Reading> => {
    const layers = await api('GET', `/meta/view/${name}/layers`);
    const l = layers.body?.data ?? layers.body;
    const listed = await api('GET', '/meta/view');
    const items: any[] = Array.isArray(listed.body?.data) ? listed.body.data
      : Array.isArray(listed.body?.data?.items) ? listed.body.data.items
        : Array.isArray(listed.body?.items) ? listed.body.items : [];
    return {
      byName: whose(await api('GET', `/meta/view/${name}`)),
      layers: `${layers.status} code=${l?.code === null || l?.code === undefined ? 'none' : `${l.code._packageId ?? '-'}/${l.code.label}`} `
        + `overlay=${l?.overlay?.label} pkg=${l?.packageId ?? '-'} resettable=${l?.resettable}`,
      env: whose(await api('GET', `/meta/view/_env/${name}`)),
      namingGoneApp: whose(await api('GET', `/meta/view/${name}?package=${encodeURIComponent(APP)}`)),
      list: `${listed.status} ${items.filter((i) => i?.name === name).map((i) => `pkg=${i._packageId ?? '-'} prov=${i._provenance ?? '-'} label=${i.label}`).join(' | ')}`,
    };
  };

  const readAll = async (): Promise<Record<string, Reading>> => ({
    [NAMED]: await read(NAMED),
    [DEFAULT]: await read(DEFAULT),
    [OWN]: await read(OWN),
  });

  let beforeUninstall: Record<string, Reading>;
  let uninstall: Answer;
  let sameProcess: Record<string, Reading>;
  let reinstallSameProcess: Answer;
  let reinstalledSameProcess: Record<string, Reading>;
  let uninstallAgain: Answer;
  let afterRestart: Record<string, Reading>;
  let reinstall: Answer;
  let installedAfterRestart: Record<string, Reading>;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-41033-kept-container-'));
    databaseFile = join(storageDir, 'data.sqlite');

    // ── boot 1: install the app and store the administrator's container row ──
    await boot();
    const install = await api('POST', ROUTE, INSTALL_BODY);
    expect(install.status, JSON.stringify(install.body)).toBe(200);
    await layContainerRow();
    await stack.stop?.();

    // ── boot 2: the row is hydrated at boot, as on a real deployment ──
    await boot();
    beforeUninstall = await readAll();
    uninstall = await api('DELETE', `${ROUTE}/${APP}`);
    sameProcess = await readAll();
    // The reinstall in the same process, read against boot 4, then gone again for boot 3.
    reinstallSameProcess = await api('POST', ROUTE, INSTALL_BODY);
    reinstalledSameProcess = await readAll();
    uninstallAgain = await api('DELETE', `${ROUTE}/${APP}`);
    await stack.stop?.();

    // ── boot 3: the restart without the app, then the reinstall ──
    await boot();
    afterRestart = await readAll();
    reinstall = await api('POST', ROUTE, INSTALL_BODY);
    await stack.stop?.();

    // ── boot 4: a restart with the app installed ──
    await boot();
    installedAfterRestart = await readAll();
  }, 900_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('PRECONDITION: before the uninstall the shipped list names are served as the app\'s customization', () => {
    expect(beforeUninstall[NAMED].byName).toMatch(SERVED_AS_APP);
    expect(beforeUninstall[DEFAULT].byName).toMatch(SERVED_AS_APP);
  });

  it('PREMISE: after a restart the shipped list names are items of no package (else the ruling\'s premise is false)', () => {
    expect(afterRestart[NAMED].byName).toMatch(/^200 pkg=- .*label=All items \(ours\)$/);
    expect(afterRestart[DEFAULT].byName).toMatch(/^200 pkg=- /);
    expect(afterRestart[NAMED].list).toMatch(/^200 pkg=- /);
  });

  it('the uninstall answers 200', () => {
    expect(uninstall.status, JSON.stringify(uninstall.body)).toBe(200);
  });

  it('in the same process the five reads of each list name already answer what they answer after the restart', () => {
    expect(sameProcess).toEqual(afterRestart);
    expect(sameProcess[NAMED].byName).toMatch(/^200 pkg=- .*label=All items \(ours\)$/);
  });

  it('a reinstall in the same process answers what a restart with the app installed answers', () => {
    expect(reinstallSameProcess.status, JSON.stringify(reinstallSameProcess.body)).toBe(200);
    expect(uninstallAgain.status, JSON.stringify(uninstallAgain.body)).toBe(200);
    expect(reinstall.status, JSON.stringify(reinstall.body)).toBe(200);
    expect(reinstalledSameProcess).toEqual(installedAfterRestart);
    expect(reinstalledSameProcess[NAMED].byName).toMatch(SERVED_AS_APP);
  });
});
