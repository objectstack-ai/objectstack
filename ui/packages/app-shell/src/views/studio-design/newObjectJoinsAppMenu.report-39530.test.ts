// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39530 — the menu join a new object makes (objectstack#36748) is
 * the same one a new report makes, its entry a report entry: no label, an id
 * no entry holds, and only an entry that opens the report counts as one
 * already there (an object of the same name does not). The save itself is the
 * object path's, pinned by `newObjectJoinsAppMenu-36748` and, for a report,
 * by `ReportNewPage.joinsAppMenu-39530`.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../layout/designModeMenuSave.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../layout/designModeMenuSave')>()),
  consoleAppMenuDoors: vi.fn(() => {
    throw new Error('doors unavailable');
  }),
}));
import { addNewReportToAppMenu, appMenuEntry } from './newObjectJoinsAppMenu';
import type { AppMenuSaveDoors, AppMenuSaveTexts } from '../../layout/designModeMenuSave';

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
