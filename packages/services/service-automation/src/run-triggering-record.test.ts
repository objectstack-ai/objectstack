// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The record a `runAs: 'system'` run was started on, on the context
 * its writes carry: what a record it creates takes its company from.
 */

import { describe, expect, it } from 'vitest';
import { TRIGGERING_RECORD, triggeringRecordOf } from '@objectstack/core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { resolveRunDataContext } from './runtime-identity.js';

const recordOfRun = (context: Record<string, unknown>) =>
  triggeringRecordOf(resolveRunDataContext({ runAs: 'system', userId: 'u1', tenantId: 'org_1', ...context } as AutomationContext));

describe('[ADR-0117] the record a system run was started on', () => {
  it('is the object and the id the trigger bound', () => {
    expect(recordOfRun({ object: 'contract', event: 'record-after-update', record: { id: 'c1', owning_company_id: 'east' } })).toEqual({ object: 'contract', id: 'c1' });
    expect(recordOfRun({ object: 'contract', record: { id: 7 } })).toEqual({ object: 'contract', id: '7' });
  });

  it('after a delete carries the company the record had', () => {
    const deleted = { object: 'contract', event: 'record-after-delete', record: { id: 'c1', owning_company_id: 'east' } };
    expect(recordOfRun(deleted)).toEqual({ object: 'contract', id: 'c1', deletedCompany: 'east' });
    expect(recordOfRun({ ...deleted, record: { id: 'c1', owning_company_id: null } })).toEqual({ object: 'contract', id: 'c1' });
  });

  it('is none for a run on no stored record: a schedule, a webhook\'s body, a start by name, a record its caller may not read', () => {
    expect(recordOfRun({})).toBeUndefined();
    expect(recordOfRun({ record: { id: 'c1' } })).toBeUndefined();
    expect(recordOfRun({ object: 'contract', params: { recordId: 'c1' } })).toBeUndefined();
    expect(recordOfRun({ object: 'contract', record: { name: 'no id' } })).toBeUndefined();
    expect(recordOfRun({ object: 'contract', record: { id: 'c1' }, recordLoadDenied: true })).toBeUndefined();
  });

  it('is rebuilt from the persisted run after a pause, and on a run a decision moved to its decider', () => {
    const persisted = JSON.parse(JSON.stringify({ object: 'contract', record: { id: 'c1' }, userId: 'decider', triggerUserId: 'u1' }));
    expect(recordOfRun(persisted)).toEqual({ object: 'contract', id: 'c1' });
  });

  it('is not put on a run that acts as its user: a person\'s create takes the person\'s own company', () => {
    const context = resolveRunDataContext({ runAs: 'user', userId: 'u1', object: 'contract', record: { id: 'c1' } } as AutomationContext);
    expect(Object.getOwnPropertySymbols(context!)).not.toContain(TRIGGERING_RECORD);
  });
});
