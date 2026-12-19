// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] The pure halves of `access-impact.ts`: a proposed
 * `position_extension` read through the one position function, and the
 * explain provenance read off a set's per-cell sources. The per-person
 * computation is pinned over HTTP on a real engine
 * (`packages/runtime/src/access-impact-door.http.pin.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import {
  deniedByAdjustment,
  fieldAdjustment,
  objectCellAdjustment,
  proposedPositionGrantedSets,
  type ExplainAdjustmentProvenance,
} from './access-impact.js';
import { positionGrantedSets } from './position-granted-sets.js';
import type { SecurityCatalogEntry, SecurityCatalogReader } from './security-catalog.js';

const POSITION: SecurityCatalogEntry = {
  type: 'position', name: 'finance_approver', source: 'registry', packageId: 'com.acme.crm',
  definition: { name: 'finance_approver', permissionSets: ['sales_user', 'approver'], _packageId: 'com.acme.crm' },
};
const OTHER: SecurityCatalogEntry = {
  type: 'position', name: 'sales_manager', source: 'registry', packageId: 'com.acme.crm',
  definition: { name: 'sales_manager', permissionSets: ['sales_user'], _packageId: 'com.acme.crm' },
};

function catalog(): SecurityCatalogReader {
  return {
    resolve: async (type, name) => (type === 'position' ? [POSITION, OTHER].find((p) => p.name === name) : undefined),
    list: async (type) => (type === 'position' ? [POSITION, OTHER] : []),
    positionAdjustment: () => ({ status: 'none', skipped: [] }),
  };
}

describe('proposedPositionGrantedSets: the proposal through the one position function', () => {
  it('answers the proposed list for the position and leaves every other position as stored', async () => {
    const reader = catalog();
    const after = await proposedPositionGrantedSets(reader, POSITION, {
      packageId: 'com.acme.crm.custom', removeSets: ['sales_user'], addSets: [{ name: 'auditor' }],
    });
    expect(after.sets.map((s) => [s.name, s.origin])).toEqual([['approver', 'app'], ['auditor', 'added']]);
    expect(after.removed).toEqual(['sales_user']);
    // The stored state is untouched: the catalog's own answer for both positions.
    expect((await positionGrantedSets(reader, POSITION)).sets.map((s) => s.name)).toEqual(['sales_user', 'approver']);
    expect((await positionGrantedSets(reader, OTHER)).sets.map((s) => s.name)).toEqual(['sales_user']);
  });
});

describe('explain provenance off the per-cell sources', () => {
  const provenance: ExplainAdjustmentProvenance = {
    cells: new Map([
      ['sales_user', [
        { kind: 'object', target: 'account', cell: 'allowExport', value: false, source: 'adjusted', appValue: true },
        { kind: 'object', target: 'account', cell: 'allowRead', value: true, source: 'app' },
        { kind: 'object', target: 'lead', cell: 'allowRead', value: true, source: 'added' },
        { kind: 'field', target: 'project.budget', cell: 'readable', value: false, source: 'adjusted', appValue: true },
      ]],
    ]),
    addedBy: new Map([['auditor', 'finance_approver']]),
    removed: [],
  };

  it('a deciding cell the organization changed is cell_adjusted, with the app\'s value', () => {
    expect(objectCellAdjustment(provenance, 'sales_user', 'account', 'export'))
      .toEqual({ kind: 'cell_adjusted', permissionSet: 'sales_user', cell: 'allowExport', appValue: true });
    expect(deniedByAdjustment(provenance, ['sales_user'], 'account', 'export')).toHaveLength(1);
  });

  it('the app\'s own cell carries nothing; an added entry is row_added; an added set names its position', () => {
    expect(objectCellAdjustment(provenance, 'sales_user', 'account', 'read')).toBeUndefined();
    expect(deniedByAdjustment(provenance, ['sales_user'], 'account', 'read')).toEqual([]);
    expect(objectCellAdjustment(provenance, 'sales_user', 'lead', 'read')).toEqual({ kind: 'row_added', permissionSet: 'sales_user', cell: 'allowRead' });
    expect(objectCellAdjustment(provenance, 'auditor', 'account', 'read'))
      .toEqual({ kind: 'set_added_to_position', permissionSet: 'auditor', position: 'finance_approver' });
  });

  it('a field entry the organization changed is named on the field verdict', () => {
    expect(fieldAdjustment(provenance, ['sales_user'], 'project', 'budget'))
      .toEqual({ kind: 'cell_adjusted', permissionSet: 'sales_user', cell: 'readable', appValue: true });
    expect(fieldAdjustment(provenance, ['sales_user'], 'project', 'name')).toBeUndefined();
  });
});
