// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41283 — Studio's Access group as data:
 *  1. The addresses: the set list and a set's page are sections of the
 *     package, its tab in the query; an unknown tab lands on the first.
 *  2. 「建议给全体成员」: blocked by the bit the `everyone` anchor forbids
 *     (app-declared capabilities excused, as the runtime excuses them); an
 *     edit that gives a suggested set such a bit turns the suggestion off.
 *  3. 委派管理: read with the schema's defaults, written with the keys the
 *     editor does not show kept, removed whole.
 *  4. The package's positions that name a set; a new set's system name.
 */

import { describe, expect, it } from 'vitest';
import {
  STUDIO_ACCESS_SETS_SECTION,
  studioAccessSetPath,
  studioAccessSetTabOf,
  studioAccessSetsPath,
} from './studioAccessAddress.js';
import {
  accessSetSystemName,
  adminScopeOf,
  afterEdit,
  isDelegatable,
  isSuggested,
  packagePositionsUsing,
  suggestionBlockOf,
  withAdminScope,
  withDelegatable,
  withPositionSets,
  withPositionText,
  withSuggestion,
} from './studioAccessModel.js';
import { studioAccessPositionPath, studioAccessPositionTabOf, studioAccessPositionsPath } from './studioAccessAddress.js';

describe('Access addresses', () => {
  it('puts the list and a set on the package section, the tab in the query', () => {
    expect(STUDIO_ACCESS_SETS_SECTION).toBe('access-sets');
    expect(studioAccessSetsPath('com.acme.crm')).toBe('/studio/com.acme.crm/access-sets');
    expect(studioAccessSetPath('com.acme.crm', 'crm_rep')).toBe('/studio/com.acme.crm/access-sets?set=crm_rep');
    expect(studioAccessSetPath('com.acme.crm', 'crm_rep', 'admin')).toBe('/studio/com.acme.crm/access-sets?set=crm_rep&tab=admin');
    expect(studioAccessSetPath('com.acme.crm', 'crm_rep', 'objects')).toBe('/studio/com.acme.crm/access-sets?set=crm_rep');
  });

  it('reads the tab back, landing on object permissions when absent or unknown', () => {
    expect(studioAccessSetTabOf('?set=a&tab=usage')).toBe('usage');
    expect(studioAccessSetTabOf('?set=a')).toBe('objects');
    expect(studioAccessSetTabOf('?set=a&tab=members')).toBe('objects');
  });
});

describe('suggest for everyone', () => {
  const plain = { name: 'crm_rep', objects: { crm_account: { allowRead: true, allowEdit: true } } };
  const viewAll = { name: 'crm_rep', objects: { crm_account: { allowRead: true, viewAllRecords: true } } };

  it('is blocked by the bit the everyone anchor forbids', () => {
    expect(suggestionBlockOf(plain, [])).toBeNull();
    expect(suggestionBlockOf(viewAll, [])).not.toBeNull();
  });

  it('excuses an app-declared capability as the runtime does, and not a platform one', () => {
    const withCap = { name: 'crm_rep', systemPermissions: ['crm_export_report'] };
    expect(suggestionBlockOf(withCap, ['crm_export_report'])).toBeNull();
    expect(suggestionBlockOf(withCap, [])).not.toBeNull();
  });

  it('turns the suggestion on and off, off removing the key', () => {
    const on = withSuggestion(plain, true);
    expect(isSuggested(on)).toBe(true);
    const off = withSuggestion(on, false);
    expect(isSuggested(off)).toBe(false);
    expect('isDefault' in off).toBe(false);
  });

  it('turns a suggested set off when an edit adds a forbidden bit, and says which', () => {
    const edited = afterEdit({ ...viewAll, isDefault: true }, []);
    expect(isSuggested(edited.definition)).toBe(false);
    expect(edited.turnedOff).not.toBeNull();
    const kept = afterEdit({ ...plain, isDefault: true }, []);
    expect(isSuggested(kept.definition)).toBe(true);
    expect(kept.turnedOff).toBeNull();
  });
});

describe('delegated admin', () => {
  it('reads none, and a stored scope with the schema defaults', () => {
    expect(adminScopeOf({ name: 'x' })).toBeNull();
    expect(adminScopeOf({ adminScope: { businessUnit: 'east' } })).toEqual({
      businessUnit: 'east',
      includeSubtree: true,
      manageAssignments: false,
      assignablePermissionSets: [],
    });
  });

  it('writes the edited keys over the stored scope, keeping the rest, and removes it whole', () => {
    const def = { name: 'x', adminScope: { businessUnit: 'east', futureKey: 1 } };
    const next = withAdminScope(def, {
      businessUnit: 'east_repair',
      includeSubtree: false,
      manageAssignments: true,
      assignablePermissionSets: ['crm_rep'],
    });
    expect(next.adminScope).toEqual({
      futureKey: 1,
      businessUnit: 'east_repair',
      includeSubtree: false,
      manageAssignments: true,
      assignablePermissionSets: ['crm_rep'],
    });
    expect('adminScope' in withAdminScope(next, null)).toBe(false);
  });
});

describe('positions and names', () => {
  it('lists the package positions naming the set, by label', () => {
    const positions = [
      { name: 'b', body: { label: 'Zed', permissionSets: ['crm_rep'] }, draft: false, published: true },
      { name: 'a', body: { label: 'Alpha', permissionSets: ['crm_rep', 'other'] }, draft: false, published: true },
      { name: 'c', body: { label: 'None', permissionSets: ['other'] }, draft: false, published: true },
    ];
    expect(packagePositionsUsing('crm_rep', positions).map((p) => p.name)).toEqual(['a', 'b']);
  });

  it('offers a system name from the label under the namespace, else a random stem', () => {
    expect(accessSetSystemName('Repair Warehouse', 'crm')).toBe('crm_repair_warehouse');
    expect(accessSetSystemName('仓库管理', null, () => 0)).toBe('permset_000000');
  });
});

describe('positions', () => {
  it('puts the position list and a position on their section, the tab in the query', () => {
    expect(studioAccessPositionsPath('com.acme.crm')).toBe('/studio/com.acme.crm/access-positions');
    expect(studioAccessPositionPath('com.acme.crm', 'crm_lead')).toBe('/studio/com.acme.crm/access-positions?position=crm_lead');
    expect(studioAccessPositionPath('com.acme.crm', 'crm_lead', 'what')).toBe('/studio/com.acme.crm/access-positions?position=crm_lead&tab=what');
    expect(studioAccessPositionTabOf('?position=a&tab=members')).toBe('definition');
  });

  it('writes delegation, the default sets (each once) and the text', () => {
    const p = { name: 'crm_lead', label: 'Lead', description: 'x' };
    expect(isDelegatable(withDelegatable(p, true))).toBe(true);
    expect('delegatable' in withDelegatable({ ...p, delegatable: true }, false)).toBe(false);
    expect(withPositionSets(p, ['a', 'b', 'a']).permissionSets).toEqual(['a', 'b']);
    expect('description' in withPositionText(p, 'Lead 2', '')).toBe(false);
    expect(withPositionText(p, 'Lead 2', 'y')).toMatchObject({ label: 'Lead 2', description: 'y' });
  });

  it('offers a position a system name under the namespace, else position_', () => {
    expect(accessSetSystemName('Storekeeper', 'repair', () => 0, 'position_')).toBe('repair_storekeeper');
    expect(accessSetSystemName('仓管员', null, () => 0, 'position_')).toBe('position_000000');
  });
});
