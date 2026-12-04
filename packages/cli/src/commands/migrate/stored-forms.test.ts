// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
// Paid during collection, not inside a case's clocked window (check:test-source-alias):
// `censusVerifiesSwitch`'s module reaches it through a dynamic import.
import '@objectstack/spec/migrations';
import type { StoredFormAddressPlan, StoredFormCensus } from '@objectstack/metadata-protocol';
import { storedFormBodyRefusalSummary, storedFormBodyRefusalText, storedFormRunRefusal } from './stored-forms.js';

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

describe('[ADR-0159 D2] the census is never green over a form body the protocol-19 `form` schema refuses', () => {
  const refusal = (writes: boolean) => ({
    form: 'crm_lead.intake', address: { kind: 'environment' }, outcome: writes ? 'move' : 'keep', writes, row: ROW,
    path: '', message: 'Unrecognized key(s) on this form: data', action: 'PUT /api/v1/meta/form/crm_lead.intake?package=com.acme.crm.custom',
  }) as unknown as NonNullable<StoredFormCensus['bodyRefusals']>[number];
  const kept = (bodyRefusals?: StoredFormCensus['bodyRefusals']): StoredFormCensus => ({ ...census([plan('keep')]), ...(bodyRefusals ? { bodyRefusals } : {}) });

  it('a kept form row the schema refuses keeps the switch from being recorded (ablate: drop the verdict from censusVerifiesSwitch)', async () => {
    const { censusVerifiesSwitch } = await import('./protocol.js');
    expect(censusVerifiesSwitch(kept([refusal(false)]))).toBe(false);
    expect(storedFormBodyRefusalSummary([refusal(false)])).toContain('1 stored form row(s)');
    expect(storedFormBodyRefusalText(refusal(false))).toContain('?package=com.acme.crm.custom');
  });

  it('CONTROL: the same census with no refused body verifies the switch', async () => {
    const { censusVerifiesSwitch } = await import('./protocol.js');
    expect(censusVerifiesSwitch(kept([]))).toBe(true);
    expect(censusVerifiesSwitch(kept())).toBe(true);
  });
});
