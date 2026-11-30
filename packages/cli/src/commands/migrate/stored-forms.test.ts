// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import type { StoredFormAddressPlan, StoredFormCensus } from '@objectstack/metadata-protocol';
import { storedFormRunRefusal } from './stored-forms.js';

// The report's sentence is read alone: no stack is booted here, so nothing the
// command loads to boot one is loaded (each package the boot reaches is mocked).
vi.mock('@objectstack/metadata-protocol', () => ({}));
vi.mock('@objectstack/rest', () => ({}));
vi.mock('@objectstack/runtime', () => ({}));
vi.mock('@objectstack/plugin-security', () => ({}));
vi.mock('@objectstack/platform-objects/plugin', () => ({}));
vi.mock('@objectstack/driver-sql', () => ({}));
vi.mock('@objectstack/driver-turso', () => ({}));
vi.mock('@objectstack/service-datasource', () => ({}));

const ROW = { type: 'view', name: 'crm_lead.intake', form: 'crm_lead.intake' } as const;
const plan = (outcome: StoredFormAddressPlan['outcome'], extra: Record<string, unknown> = {}): StoredFormAddressPlan => ({
  form: 'crm_lead.intake', address: { kind: 'environment' }, served: ROW, behind: [], untouched: [], alsoReadAt: [], outcome,
  ...(outcome === 'move' || outcome === 'keep' ? { destination: { kind: 'environment_form' } } : {}),
  ...(outcome === 'left_in_place' ? { reason: 'served_by_no_door' } : {}),
  ...extra,
} as unknown as StoredFormAddressPlan);
const census = (forms: StoredFormAddressPlan[], canSwitch = true): StoredFormCensus => ({
  forms, unreadable: [], drafts: [], sharedSlugs: [],
  precheck: { canSwitch, holds: [], counts: { keep: 0, move: 0, remove: 0, hold: 0, left_in_place: 0 } },
});
const engine = (transactions: boolean) => ({
  transaction: async (fn: () => Promise<void>) => fn(),
  getDefaultDriverName: () => 'default',
  getDriverByName: () => ({ beginTransaction: async () => ({}), supports: { transactionsUnsupported: !transactions } }),
});

describe('[ADR-0159 D7] the census report says where the upgrade\'s run will be refused (a database that cannot roll back)', () => {
  it('a census that moves a row, on a driver that cannot roll back: the report names the driver and what to do (ablate: the report\'s read of the rollback)', () => {
    const text = storedFormRunRefusal(census([plan('move')]), engine(false));
    expect(text).toContain("'default' cannot roll back");
    expect(text).toContain('supports transactions');
    expect(text).toContain('stay on the release');
  });

  it('CONTROL: the same census on a driver that can roll back says nothing more', () => {
    expect(storedFormRunRefusal(census([plan('move')]), engine(true))).toBeUndefined();
  });

  it('CONTROL: a census that writes and takes nothing, or that holds the upgrade, says nothing more', () => {
    expect(storedFormRunRefusal(census([plan('left_in_place'), plan('keep')]), engine(false))).toBeUndefined();
    expect(storedFormRunRefusal(census([plan('move')], false), engine(false))).toBeUndefined();
  });
});
