// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40373 — an item stored in a customization package
 * (`<base>.custom`, the package a code-defined or installed app's
 * customizations go to) joins a menu of its BASE, whose apps the pair does
 * not hold: the app the designer was opened from when it is one of the
 * base's apps, else the base's one app. The menu is saved as the base app's
 * override, in the pair, through the design mode's menu save.
 *
 * Real subjects: the join and `saveAppMenu`. The metadata client and the
 * package doors are fakes.
 */

import { describe, expect, it, vi } from 'vitest';
import { addNewObjectToAppMenu, addNewReportToAppMenu } from './newObjectJoinsAppMenu';
import type { AppMenuSaveDoors, AppMenuSaveTexts } from '../../layout/designModeMenuSave';

vi.mock('../../assistant/assistantBus.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh: vi.fn(),
}));

/** A code-defined app's package: read-only, so its customizations go to {@link PAIR}. */
const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const TEXTS: AppMenuSaveTexts = { notListed: 'not listed', pendingDraft: 'pending', noVersion: 'no version', notWritable: 'no' };

function fixture({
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

const savedBody = (client: ReturnType<typeof fixture>['client']) =>
  client.save.mock.calls.at(-1)?.[2] as { name?: string; navigation?: unknown[]; overrides?: unknown } | undefined;

describe('an item stored in a customization package joins a menu of its base (objectstack#40373)', () => {
  it('a report joins the menu of the app the designer was opened from, saved as that app’s override in the pair', async () => {
    const { client, doors, calls } = fixture({ apps: [{ name: 'crm', label: 'CRM' }, { name: 'crm_service', label: 'Service' }] });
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
    const { client, doors } = fixture({ apps: [{ name: 'crm', label: 'CRM' }, { name: 'crm_service', label: 'Service' }] });
    const join = await addNewReportToAppMenu(client, { packageId: PAIR, reportName: 'payments', openedIn: BASE }, TEXTS, doors);
    expect(join).toMatchObject({ kind: 'added', app: { name: 'crm' } });
  });

  it('a new object with no app it was opened from joins the base’s one app', async () => {
    const { client, doors, calls } = fixture();
    const join = await addNewObjectToAppMenu(client, { packageId: PAIR, objectName: 'crm_custom_visit' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'added', app: { name: 'crm', label: 'CRM' } });
    expect(calls).toEqual([`save app crm ${PAIR}`, `publish app crm ${PAIR}`]);
    expect(savedBody(client)?.navigation?.at(-1)).toEqual({ id: 'nav_crm_custom_visit', type: 'object', objectName: 'crm_custom_visit' });
  });

  it.each([
    ['no app it was opened from', undefined],
    ['an app that is not one of the base’s', 'helpdesk'],
  ])('several apps in the base and %s: nothing is written', async (_case, openedIn) => {
    const { client, doors } = fixture({ apps: [{ name: 'crm' }, { name: 'crm_service' }] });
    const join = await addNewObjectToAppMenu(client, { packageId: PAIR, objectName: 'crm_custom_visit', openedIn }, TEXTS, doors);
    expect(join).toEqual({ kind: 'skipped', why: 'several-apps' });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('an entry already opening the item: nothing is written', async () => {
    const { client, doors } = fixture({ stored: [{ id: 'r', type: 'report', reportName: 'payments' }] });
    const join = await addNewReportToAppMenu(client, { packageId: PAIR, reportName: 'payments', openedIn: 'crm' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'skipped', why: 'already-there' });
    expect(client.save).not.toHaveBeenCalled();
  });

  it('CONTROL — outside a pair the app it was opened from picks nothing: several apps still leave the menu', async () => {
    const { client, doors } = fixture({ apps: [{ name: 'crm' }, { name: 'crm_service' }], baseWritable: true });
    const join = await addNewReportToAppMenu(client, { packageId: BASE, reportName: 'payments', openedIn: 'crm_service' }, TEXTS, doors);
    expect(join).toEqual({ kind: 'skipped', why: 'several-apps' });
    expect(client.save).not.toHaveBeenCalled();
  });
});
