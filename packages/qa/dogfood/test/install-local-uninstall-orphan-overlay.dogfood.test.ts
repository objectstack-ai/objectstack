// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — after a marketplace uninstall (`DELETE
// /api/v1/marketplace/install-local/:manifestId`), a customization the
// administrator saved without a package before ADR-0146 closed that write, and
// never moved, answers in the same process what it answers after a restart:
// an item of no package (ruling A on #37500, record 7626610023).
//
// ## What was measured before the fix
//
// On `main` (readings 7625832116), with the app's dashboard customized by an
// old package-less row: after the uninstall the row was kept (correct, the
// ruling keeps it) but, until the next restart, every read still filed it
// under the gone app. The read by name served `_packageId: <app>`, the layered
// read presented the row as the app's shipped document, the list filed it
// under the app, the environment address (`_env`) refused 409, and the read
// naming the gone app (`?package=<app>`) answered 200. After a restart the
// same row was the environment's own item: no package, `_env` 200, the read
// naming the gone app 409.
//
// The registry keeps the row's bare-slot entry on uninstall on purpose (a
// tenant's row is not the package's to take), but the entry was hydrated
// wearing the app's envelope (`_packageId`, `_packageVersion`,
// `_provenance: 'package'`), and the uninstall left that envelope on it. The
// fix hands the row back to the hydrator at the uninstall, so the entry is the
// one a restart composes; a row bound to the app by its own `package_id`
// column keeps that binding, as it does after a restart (contract review
// 7632514040, M1).
//
// ## What this file pins
//
//   1. PRECONDITION: before the uninstall the row is served as the app's
//      customization (boot-hydrated, as on a real deployment).
//   2. In the same process after the uninstall, the five reads (by name,
//      layered, `_env`, `?package=<gone app>`, list) answer an item of no
//      package — and equal the answers after a restart over the same data.
//   3. Nothing stored is touched: the row is still there, bound to no package.
//   4. CONTROL: the console's "Delete package" door on a package authored in
//      the environment answers the same before and after a restart (it did
//      already).
//   5. CONTROL: a reinstall makes the row the app's customization again, and
//      an edit made while the app was gone is kept.
//   6. A second dashboard of the app whose stored row is bound to the app by
//      its `package_id` column answers in the same process what it answers
//      after a restart, too.
//   7. A reinstall in the same process answers, for both rows, what a restart
//      with the app installed answers (contract review 7632514040, S1).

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
const APP = 'com.qa.orphan-overlay';
const DASH = 'qaorphov_board';
const AUTHORED = 'com.qa.orphan-authored';
const AUTHORED_DASH = 'qaorphau_board';
const BOUND = 'qaorphov_bound';

const INSTALL_BODY = {
  manifest: {
    id: APP, namespace: 'qaorphov', name: 'QA orphan overlay', version: '1.0.0', type: 'app',
    engines: { protocol: `^${PROTOCOL_MAJOR}` },
    dashboards: [{ name: DASH, label: 'Board (shipped)', widgets: [] }, { name: BOUND, label: 'Bound (shipped)', widgets: [] }],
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

describe('dogfood: after a marketplace uninstall, an old package-less customization is an item of no package at once', () => {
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

  const layRow = (name: string, label: string, packageId: string | null = null) =>
    stack.kernel.getService<IDataEngine>('objectql').insert('sys_metadata', {
      type: 'dashboard', name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge',
      state: 'active', version: 1, metadata: JSON.stringify({ name, label, widgets: [] }),
    }, SYS);

  const storedRows = async (name: string): Promise<string[]> =>
    ((await stack.kernel.getService<IDataEngine>('objectql').find('sys_metadata', { where: { type: 'dashboard', name } }, SYS)) as any[])
      .map((r) => `${r.state}:${r.package_id ?? 'null'}`).sort();

  const whose = (a: Answer): string => {
    const b = a.body?.data ?? a.body;
    const item = b?.item ?? b;
    return a.status === 200
      ? `200 pkg=${item?._packageId ?? '-'} prov=${item?._provenance ?? '-'} label=${item?.label}`
      : `${a.status} ${a.body?.error?.code ?? a.body?.code ?? ''}`;
  };

  const read = async (name: string, gone: string): Promise<Reading> => {
    const layers = await api('GET', `/meta/dashboard/${name}/layers`);
    const l = layers.body?.data ?? layers.body;
    const listed = await api('GET', '/meta/dashboard');
    const items: any[] = Array.isArray(listed.body?.data) ? listed.body.data
      : Array.isArray(listed.body?.data?.items) ? listed.body.data.items
        : Array.isArray(listed.body?.items) ? listed.body.items : [];
    return {
      byName: whose(await api('GET', `/meta/dashboard/${name}`)),
      layers: `${layers.status} code=${l?.code === null || l?.code === undefined ? 'none' : `${l.code._packageId ?? '-'}/${l.code.label}`} `
        + `overlay=${l?.overlay?.label} pkg=${l?.packageId ?? '-'} resettable=${l?.resettable}`,
      env: whose(await api('GET', `/meta/dashboard/_env/${name}`)),
      namingGoneApp: whose(await api('GET', `/meta/dashboard/${name}?package=${encodeURIComponent(gone)}`)),
      list: `${listed.status} ${items.filter((i) => i?.name === name).map((i) => `pkg=${i._packageId ?? '-'} prov=${i._provenance ?? '-'} label=${i.label}`).join(' | ')}`,
    };
  };

  let beforeUninstall: Reading;
  let uninstall: Answer;
  let sameProcess: Reading;
  let storedAfter: string[];
  let authoredDelete: Answer;
  let authoredSameProcess: Reading;
  let editAfterUninstall: Answer;
  let afterRestart: Reading;
  let authoredAfterRestart: Reading;
  let reinstall: Answer;
  let reinstalled: Reading;
  let boundBefore: Reading;
  let boundSameProcess: Reading;
  let boundAfterRestart: Reading;
  let reinstallSameProcess: Answer;
  let reinstalledSameProcess: Reading;
  let boundReinstalledSameProcess: Reading;
  let uninstallAgain: Answer;
  let installedAfterRestart: Reading;
  let boundInstalledAfterRestart: Reading;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-install-local-orphan-overlay-'));
    databaseFile = join(storageDir, 'data.sqlite');

    // ── boot 1: install the app, store the old-style row, and the authored CONTROL ──
    await boot();
    const install = await api('POST', ROUTE, INSTALL_BODY);
    expect(install.status, JSON.stringify(install.body)).toBe(200);
    await layRow(DASH, 'Board (ours, never moved)');
    await layRow(BOUND, 'Bound (row bound to the app)', APP);
    const created = await api('POST', '/packages', { manifest: { id: AUTHORED, name: 'QA orphan authored', version: '0.1.0', type: 'app', namespace: 'qaorphau' } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect((await api('PUT', `/meta/dashboard/${AUTHORED_DASH}?package=${AUTHORED}`, { name: AUTHORED_DASH, label: 'Authored (own)', widgets: [] })).status).toBe(200);
    expect((await api('POST', `/packages/${AUTHORED}/publish-drafts`, {})).status).toBe(200);
    await layRow(AUTHORED_DASH, 'Authored (old package-less row)');
    await stack.stop?.();

    // ── boot 2: the rows are hydrated at boot, as on a real deployment ──
    await boot();
    beforeUninstall = await read(DASH, APP);
    boundBefore = await read(BOUND, APP);
    uninstall = await api('DELETE', `${ROUTE}/${APP}`);
    sameProcess = await read(DASH, APP);
    boundSameProcess = await read(BOUND, APP);
    storedAfter = await storedRows(DASH);
    authoredDelete = await api('DELETE', `/packages/${AUTHORED}`);
    authoredSameProcess = await read(AUTHORED_DASH, AUTHORED);
    editAfterUninstall = await api('PUT', `/meta/dashboard/${DASH}`, { name: DASH, label: 'Board (edited while the app was gone)', widgets: [] });
    // The reinstall in the same process, read against boot 4, then gone again for boot 3.
    reinstallSameProcess = await api('POST', ROUTE, INSTALL_BODY);
    reinstalledSameProcess = await read(DASH, APP);
    boundReinstalledSameProcess = await read(BOUND, APP);
    uninstallAgain = await api('DELETE', `${ROUTE}/${APP}`);
    await stack.stop?.();

    // ── boot 3: the restart, then the reinstall CONTROL ──
    await boot();
    afterRestart = await read(DASH, APP);
    boundAfterRestart = await read(BOUND, APP);
    authoredAfterRestart = await read(AUTHORED_DASH, AUTHORED);
    reinstall = await api('POST', ROUTE, INSTALL_BODY);
    reinstalled = await read(DASH, APP);
    await stack.stop?.();

    // ── boot 4: a restart with the app installed ──
    await boot();
    installedAfterRestart = await read(DASH, APP);
    boundInstalledAfterRestart = await read(BOUND, APP);
  }, 900_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('PRECONDITION: before the uninstall the row is served as the app\'s customization', () => {
    expect(beforeUninstall.byName).toBe(`200 pkg=${APP} prov=package label=Board (ours, never moved)`);
    expect(beforeUninstall.list).toContain(`pkg=${APP}`);
  });

  it('PREMISE: after a restart the kept row is an item of no package (else the ruling\'s premise is false)', () => {
    expect(afterRestart.byName).toBe('200 pkg=- prov=- label=Board (edited while the app was gone)');
    expect(afterRestart.env).toBe('200 pkg=- prov=- label=Board (edited while the app was gone)');
    expect(afterRestart.namingGoneApp).toBe('409 RESOURCE_CONFLICT');
    expect(afterRestart.layers).toMatch(/^200 code=none /);
    expect(afterRestart.list).toBe('200 pkg=- prov=- label=Board (edited while the app was gone)');
  });

  it('the uninstall answers 200 and touches no stored row', () => {
    expect(uninstall.status, JSON.stringify(uninstall.body)).toBe(200);
    expect(storedAfter).toEqual(['active:null']);
  });

  it('in the same process the five reads already answer what they answer after the restart', () => {
    const relabel = (r: Reading): Reading => JSON.parse(JSON.stringify(r).replaceAll('Board (ours, never moved)', 'LABEL'));
    const restart = JSON.parse(JSON.stringify(afterRestart).replaceAll('Board (edited while the app was gone)', 'LABEL'));
    expect(relabel(sameProcess)).toEqual(restart);
  });

  it('an edit made while the app is gone is saved on the kept row', () => {
    expect(editAfterUninstall.status, JSON.stringify(editAfterUninstall.body)).toBe(200);
  });

  it('CONTROL: the console\'s Delete package door answers the same before and after a restart', () => {
    expect(authoredDelete.status, JSON.stringify(authoredDelete.body)).toBe(200);
    expect(authoredSameProcess).toEqual(authoredAfterRestart);
    expect(authoredSameProcess.byName).toBe('200 pkg=- prov=- label=Authored (old package-less row)');
  });

  it('CONTROL: a reinstall makes the row the app\'s customization again, keeping the edit', () => {
    expect(reinstall.status, JSON.stringify(reinstall.body)).toBe(200);
    expect(reinstalled.byName).toBe(`200 pkg=${APP} prov=package label=Board (edited while the app was gone)`);
    expect(reinstalled.layers).toContain(`code=${APP}/Board (shipped)`);
  });

  it('a row bound to the app by its own column: the same process answers what a restart answers', () => {
    expect(boundBefore.byName).toBe(`200 pkg=${APP} prov=package label=Bound (row bound to the app)`);
    expect(boundSameProcess).toEqual(boundAfterRestart);
    // A literal too (record 7635185023, N5): the binding stays, the envelope goes.
    expect(boundSameProcess.byName).toBe(`200 pkg=${APP} prov=- label=Bound (row bound to the app)`);
  });

  it('a reinstall in the same process answers what a restart with the app installed answers', () => {
    expect(reinstallSameProcess.status, JSON.stringify(reinstallSameProcess.body)).toBe(200);
    expect(uninstallAgain.status, JSON.stringify(uninstallAgain.body)).toBe(200);
    expect(reinstalledSameProcess).toEqual(installedAfterRestart);
    expect(boundReinstalledSameProcess).toEqual(boundInstalledAfterRestart);
    expect(reinstalled).toEqual(installedAfterRestart);
  });
});
