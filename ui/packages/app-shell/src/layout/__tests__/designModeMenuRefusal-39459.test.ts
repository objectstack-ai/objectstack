// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app's menu refused at selection under the design mode
 * (objectstack#39459, epic objectstack#39368 invariant 3): the check
 * (`appMenuSelectionRefusal`) reads where the menu's save would write, and
 * only reads. The menu's editor drawing the answer is pinned in
 * `DesignModeMenu-36363.test.tsx`.
 *
 * Real subject: `appMenuSelectionRefusal`. The package list and the metadata
 * client are fakes that record what is read.
 */

import { describe, expect, it, vi } from 'vitest';
import { appMenuSelectionRefusal, type AppMenuSelectionDoors } from '../designModeMenuRefusal';

const TEXTS = { notListed: 'not listed', pendingDraft: 'pending', walled: 'walled', pairNotWritable: 'pair read-only' };
const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';

function doors(
  listed: Array<[string, boolean]>,
  drafts: Record<string, unknown> = {},
): AppMenuSelectionDoors & { client: { getDraft: ReturnType<typeof vi.fn> } } {
  return {
    listPackages: async () => new Map(listed.map(([id, writable]) => [id, { writable }])),
    client: { getDraft: vi.fn(async (_type: string, _name: string, at: { packageId?: string }) => drafts[at.packageId ?? ''] ?? null) },
  };
}

const input = (walled = false) => ({ appName: 'crm', packageId: BASE, walled });

describe('appMenuSelectionRefusal reads where the menu save would write (objectstack#39459)', () => {
  it("the app's own writable package: a draft of the app pending there refuses; none, nothing does", async () => {
    const pending = doors([[BASE, true]], { [BASE]: { item: { name: 'crm', navigation: [] } } });
    expect(await appMenuSelectionRefusal(input(), TEXTS, pending)).toBe('pending');
    expect(pending.client.getDraft).toHaveBeenCalledWith('app', 'crm', { packageId: BASE });
    expect(await appMenuSelectionRefusal(input(), TEXTS, doors([[BASE, true]]))).toBeNull();
  });

  it('an empty draft envelope is no pending draft', async () => {
    expect(await appMenuSelectionRefusal(input(), TEXTS, doors([[BASE, true]], { [BASE]: { item: {} } }))).toBeNull();
  });

  it('a package the server does not list refuses', async () => {
    expect(await appMenuSelectionRefusal(input(), TEXTS, doors([]))).toBe('not listed');
  });

  it('an installed app: walled door, pair listed read-only, a draft pending in the pair', async () => {
    expect(await appMenuSelectionRefusal(input(true), TEXTS, doors([[BASE, false]]))).toBe('walled');
    expect(await appMenuSelectionRefusal(input(), TEXTS, doors([[BASE, false], [PAIR, false]]))).toBe('pair read-only');
    const pending = doors([[BASE, false], [PAIR, true]], { [PAIR]: { item: { name: 'crm' } } });
    expect(await appMenuSelectionRefusal(input(), TEXTS, pending)).toBe('pending');
    expect(pending.client.getDraft).toHaveBeenCalledWith('app', 'crm', { packageId: PAIR });
  });

  it('an installed app with a writable pair holding no draft, or no pair listed yet, is not refused', async () => {
    expect(await appMenuSelectionRefusal(input(), TEXTS, doors([[BASE, false], [PAIR, true]]))).toBeNull();
    const unpaired = doors([[BASE, false]]);
    expect(await appMenuSelectionRefusal(input(), TEXTS, unpaired)).toBeNull();
    // A pair not listed yet holds no draft: nothing is read for it.
    expect(unpaired.client.getDraft).not.toHaveBeenCalled();
  });

  it('a client with no draft read looks for no draft', async () => {
    const d = { listPackages: async () => new Map([[BASE, { writable: true }]]), client: {} };
    expect(await appMenuSelectionRefusal(input(), TEXTS, d)).toBeNull();
  });
});
