// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39530 — the menu join a new object makes (objectstack#36748) is
 * the same one a new report makes, its entry a report entry: no label, an id
 * no entry holds, and only an entry that opens the report counts as one
 * already there (an object of the same name does not). The save itself is the
 * object path's, pinned by `newObjectJoinsAppMenu-36748` and, for a report,
 * by `ReportNewPage.joinsAppMenu-39530`.
 *
 * objectstack#40373 — an item stored in a customization package
 * (`<base>.custom`, where a code-defined or installed app's customizations
 * go) joins a menu of its BASE, whose apps the pair does not hold: the app
 * the designer was opened from when it is one of the base's apps, else the
 * base's one app; saved as that app's override, in the pair, through the
 * real `saveAppMenu` (its doors passed in, so the mock below is not reached).
 */

import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../layout/designModeMenuSave.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../layout/designModeMenuSave')>()),
  consoleAppMenuDoors: vi.fn(() => {
    throw new Error('doors unavailable');
  }),
}));
import type { AppMenuSaveDoors, AppMenuSaveTexts } from '../../layout/designModeMenuSave';

// The `unit` project runs `isolate: false`: a file that ran earlier in the same
// worker and loaded `newObjectJoinsAppMenu` leaves a cached copy bound to the
// REAL `consoleAppMenuDoors`, and a static import here would read that copy.
// So the module is taken after `resetModules`, at module scope, where no
// test or hook timeout covers the load. The reset at the end keeps the copy bound
// to the mock from reaching the files that run after this one.
vi.resetModules();
// Dynamic imports of the code under test: their first load is paid here, never
// inside a case's clock (`check:test-source-alias`).
await import('@objectstack/spec/kernel');
await import('@objectstack/formula/eval-permissions');
const { addNewObjectToAppMenu, addNewReportToAppMenu, appMenuEntry } = await import('./newObjectJoinsAppMenu');
afterAll(() => vi.resetModules());

const PKG = 'com.example.crm';
const TEXTS: AppMenuSaveTexts = { notListed: 'not listed', pendingDraft: 'pending', noVersion: 'no version', notWritable: 'no' };

function fixture(stored: unknown[]) {
  const client = {
    list: vi.fn(async () => [{ name: 'crm', label: 'CRM' }]),
    layered: vi.fn(async () => ({ effective: { name: 'crm', label: 'CRM', navigation: stored }, code: null })),
    save: vi.fn(async (): Promise<unknown> => ({})),
    publish: vi.fn(async (): Promise<unknown> => ({})),
    reset: vi.fn(async (): Promise<unknown> => ({})),
  };
  const doors: AppMenuSaveDoors = {
    listPackages: async () => new Map([[PKG, { manifest: { id: PKG, version: '0.1.0' }, writable: true }]]) as never,
    ensureCustomization: async () => {
      throw new Error('not asked');
    },
    client,
  };
  return { client, doors };
}

describe('a new report’s menu entry (objectstack#39530)', () => {
  it('is a report entry with no label and an id no entry holds', () => {
    expect(appMenuEntry({ type: 'report', reportName: 'payments' }, [{ id: 'nav_payments' }])).toEqual({
      id: 'nav_payments_2',
      type: 'report',
      reportName: 'payments',
    });
  });

  it('an entry opening the report is one already there; nothing is written', async () => {
    const { client, doors } = fixture([{ id: 'r', type: 'report', reportName: 'payments' }]);
    expect(await addNewReportToAppMenu(client, { packageId: PKG, reportName: 'payments' }, TEXTS, doors)).toEqual({
      kind: 'skipped',
      why: 'already-there',
    });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('an object entry of the same name does not open the report', async () => {
    const { client, doors } = fixture([{ id: 'nav_payments', type: 'object', objectName: 'payments' }]);
    // The save goes ahead; what it writes is the report entry beside the object's.
    await addNewReportToAppMenu(client, { packageId: PKG, reportName: 'payments' }, TEXTS, doors);
    const body = (client.save.mock.calls as unknown as Array<[string, string, { navigation: unknown[] }]>)[0][2];
    expect(body.navigation).toEqual([
      expect.objectContaining({ id: 'nav_payments', type: 'object', objectName: 'payments' }),
      expect.objectContaining({ id: 'nav_payments_2', type: 'report', reportName: 'payments' }),
    ]);
  });

  it('doors that cannot be made are a failed join, never a throw over the saved report', async () => {
    const { client } = fixture([]);
    // No doors passed: the console's are made, and here they throw.
    const join = await addNewReportToAppMenu(client, { packageId: PKG, reportName: 'payments' }, TEXTS);
    expect(join).toMatchObject({ kind: 'failed', app: { name: 'crm' } });
    expect((join as { error: Error }).error.message).toBe('doors unavailable');
    expect(client.save).not.toHaveBeenCalled();
  });
});

/** A code-defined app's package: read-only, so its customizations go to {@link PAIR}. */
const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';

function pairFixture({
  apps = [{ name: 'crm', label: 'CRM' }] as Array<Record<string, unknown>>,
  baseWritable = false,
  stored = [{ id: 'nav_account', type: 'object', objectName: 'account' }] as unknown[],
} = {}) {
  const calls: string[] = [];
  const client = {
    list: vi.fn(async (_type: string, options: { packageId: string }) => (options.packageId === BASE ? apps : [])),
    layered: vi.fn(async (_type: string, name: string, options: { packageId?: string }) =>
      // The base's app as code defines it; nothing of it is stored in the pair yet.
      options.packageId === BASE
        ? { effective: null, code: { name, label: name, navigation: stored }, overlay: null }
        : { effective: null, code: null, overlay: null },
    ),
    save: vi.fn(async (type: string, name: string, _body: unknown, options: Record<string, unknown>) => {
      calls.push(`save ${type} ${name} ${String(options.packageId)}`);
      return {};
    }),
    publish: vi.fn(async (type: string, name: string, options: { packageId?: string }) => {
      calls.push(`publish ${type} ${name} ${String(options.packageId)}`);
      return {};
    }),
    reset: vi.fn(async () => ({})),
  };
  const doors: AppMenuSaveDoors = {
    listPackages: async () =>
      new Map([
        [BASE, { id: BASE, name: BASE, manifest: { id: BASE, version: '1.2.0' }, writable: baseWritable }],
        [PAIR, { id: PAIR, name: PAIR, manifest: { id: PAIR, version: '0.0.1' }, writable: true }],
      ]),
    ensureCustomization: vi.fn(async () => ({ basePackageId: BASE, packageId: PAIR, namespace: 'crm_custom', created: false, writable: true })),
    client,
  };
  return { client, doors, calls };
}

const savedBody = (client: ReturnType<typeof pairFixture>['client']) =>
  client.save.mock.calls.at(-1)?.[2] as { name?: string; navigation?: unknown[]; overrides?: unknown } | undefined;

describe('an item stored in a customization package joins a menu of its base (objectstack#40373)', () => {
  it('a report joins the menu of the app the designer was opened from, saved as that app’s override in the pair', async () => {
    const { client, doors, calls } = pairFixture({ apps: [{ name: 'crm', label: 'CRM' }, { name: 'crm_service', label: 'Service' }] });
    const join = await addNewReportToAppMenu(client, { packageId: PAIR, reportName: 'payments', openedIn: 'crm_service' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'added', app: { name: 'crm_service', label: 'Service' } });
    // The base's apps are read, never the pair's.
    expect(client.list).toHaveBeenCalledWith('app', { packageId: BASE });
    expect(calls).toEqual([`save app crm_service ${PAIR}`, `publish app crm_service ${PAIR}`]);
    expect(savedBody(client)).toMatchObject({
      name: 'crm_service',
      overrides: { package: BASE, basedOn: '1.2.0' },
      navigation: [
        expect.objectContaining({ id: 'nav_account', type: 'object', objectName: 'account' }),
        { id: 'nav_payments', type: 'report', reportName: 'payments' },
      ],
    });
  });

  it('an app routed by the base’s package id is the base’s first app', async () => {
    const { client, doors } = pairFixture({ apps: [{ name: 'crm', label: 'CRM' }, { name: 'crm_service', label: 'Service' }] });
    const join = await addNewReportToAppMenu(client, { packageId: PAIR, reportName: 'payments', openedIn: BASE }, TEXTS, doors);
    expect(join).toMatchObject({ kind: 'added', app: { name: 'crm' } });
  });

  it('a new object with no app it was opened from joins the base’s one app', async () => {
    const { client, doors, calls } = pairFixture();
    const join = await addNewObjectToAppMenu(client, { packageId: PAIR, objectName: 'crm_custom_visit' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'added', app: { name: 'crm', label: 'CRM' } });
    expect(calls).toEqual([`save app crm ${PAIR}`, `publish app crm ${PAIR}`]);
    expect(savedBody(client)?.navigation?.at(-1)).toEqual({ id: 'nav_crm_custom_visit', type: 'object', objectName: 'crm_custom_visit' });
  });

  it.each([
    ['no app it was opened from', undefined],
    ['an app that is not one of the base’s', 'helpdesk'],
  ])('several apps in the base and %s: nothing is written', async (_case, openedIn) => {
    const { client, doors } = pairFixture({ apps: [{ name: 'crm' }, { name: 'crm_service' }] });
    const join = await addNewObjectToAppMenu(client, { packageId: PAIR, objectName: 'crm_custom_visit', openedIn }, TEXTS, doors);
    expect(join).toEqual({ kind: 'skipped', why: 'several-apps' });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('an entry already opening the item: nothing is written', async () => {
    const { client, doors } = pairFixture({ stored: [{ id: 'r', type: 'report', reportName: 'payments' }] });
    const join = await addNewReportToAppMenu(client, { packageId: PAIR, reportName: 'payments', openedIn: 'crm' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'skipped', why: 'already-there' });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('CONTROL — outside a pair the app it was opened from picks nothing: several apps still leave the menu', async () => {
    const { client, doors } = pairFixture({ apps: [{ name: 'crm' }, { name: 'crm_service' }], baseWritable: true });
    const join = await addNewReportToAppMenu(client, { packageId: BASE, reportName: 'payments', openedIn: 'crm_service' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'skipped', why: 'several-apps' });
    expect(client.save).not.toHaveBeenCalled();
  });
});
