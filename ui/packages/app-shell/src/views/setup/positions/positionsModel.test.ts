// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41277 — the rules Setup's positions pages draw by, pinned
 * without a render:
 *  1. A row's source: the anchors are built-in; the platform's packages are
 *     the platform's; no package, the organization customization package or a
 *     package the server lists writable is the organization's own; anything
 *     else is the app's, by its package name. Only own positions are editable.
 *  2. The list's order: built-in (everyone, guest), app, own, platform.
 *  3. The search reads label, name, app name and the sets a row lists.
 *  4. The everyone suggestions split into pending / declined / accepted, and
 *     `confirmed` counts as accepted only with a deployment decision.
 *  5. Counts are the server's: a missing count is unknown, never 0. Sets are
 *     the server's grants when served, the definition's names otherwise.
 *  6. A generated name always passes the name rule.
 *  7. objectstack#41800 — an app's position adjusted in place: adjustable
 *     only for an app's position and a caller who may author; the served
 *     adjustment read as served; the `position_extension` row a change
 *     writes (S10, S12, S14); the supplemental set of S11; and the delegates
 *     a change takes out of reach (ADR-0168 M3).
 */

import { describe, expect, it } from 'vitest';
import { BUILTIN_IDENTITY_NAMES } from '@objectstack/spec/identity';
import type { SuggestedBinding } from '../../../services/suggestedBindingsApi.js';
import {
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  adjustedSetRows,
  adjustmentOf,
  appDefaultDifferences,
  appDefaultDiffSummary,
  changeSummary,
  delegatesLosingReach,
  distributedSetsOf,
  extensionBodyOf,
  isAdjustableSource,
  nextExtension,
  rowsAfter,
  singlePermissionsOf,
  supplementalSetName,
  withSinglePermission,
  withoutObject,
  type PositionAdjustment,
  type ServedPermissionSet,
  definitionOf,
  everyoneSuggestions,
  generatedPositionName,
  holderCountOf,
  isAssignedPosition,
  isBuiltinIdentityPosition,
  isEditableSource,
  isValidPositionName,
  NEW_POSITION_SEGMENT,
  listedSetsOf,
  matchesSearch,
  objectGrantGroups,
  orderPositions,
  otherPositionsUsing,
  peopleCountReasonOf,
  sourceOf,
  type PackageFacts,
  type ServedPosition,
} from './positionsModel.js';

const PACKAGES = new Map<string, PackageFacts>([
  ['com.example.crm', { id: 'com.example.crm', name: 'CRM', writable: false }],
  ['com.example.crm.custom', { id: 'com.example.crm.custom', name: 'CRM (custom)', writable: true }],
]);

const at = (name: string, pkg?: string | null): ServedPosition => ({ name, _packageId: pkg });

describe('a row\'s source (sourceOf)', () => {
  it.each([
    ['everyone', 'com.objectstack.identity', 'builtin'],
    ['guest', null, 'builtin'],
    ['org_admin', 'com.objectstack.identity', 'platform'],
    ['region_mgr', null, 'own'],
    ['region_mgr', ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, 'own'],
    ['region_mgr', 'com.example.crm.custom', 'own'],
    ['sales_rep', 'com.example.crm', 'app'],
  ])('%s in %s is %s', (name, pkg, kind) => {
    expect(sourceOf(at(name, pkg), PACKAGES, { position: true }).kind).toBe(kind);
  });

  it('an app position is named by its package\'s name, else its id', () => {
    expect(sourceOf(at('sales_rep', 'com.example.crm'), PACKAGES, { position: true })).toEqual({ kind: 'app', app: 'CRM' });
    expect(sourceOf(at('x', 'com.acme.hr'), PACKAGES, { position: true })).toEqual({ kind: 'app', app: 'com.acme.hr' });
  });

  it('with the package list unknown, a packaged item is never read as writable', () => {
    expect(sourceOf(at('region_mgr', 'com.example.crm.custom'), null, { position: true }).kind).toBe('app');
  });

  it('a permission set named like an anchor is not built-in', () => {
    expect(sourceOf(at('everyone', 'com.example.crm'), PACKAGES, { position: false }).kind).toBe('app');
  });

  it('only own positions are editable', () => {
    expect(isEditableSource({ kind: 'own' })).toBe(true);
    for (const kind of ['builtin', 'platform'] as const) expect(isEditableSource({ kind })).toBe(false);
    expect(isEditableSource({ kind: 'app', app: 'CRM' })).toBe(false);
  });
});

describe('the list\'s order (orderPositions)', () => {
  it('built-in first (everyone before guest), then app, own and platform, each in served order', () => {
    const served = [
      at('org_admin', 'com.objectstack.identity'),
      at('mine_b', null),
      at('guest', null),
      at('sales_rep', 'com.example.crm'),
      at('mine_a', null),
      at('everyone', null),
      at('sales_mgr', 'com.example.crm'),
    ];
    const order = orderPositions(served, (p) => sourceOf(p, PACKAGES, { position: true })).map((p) => p.name);
    expect(order).toEqual(['everyone', 'guest', 'sales_rep', 'sales_mgr', 'mine_b', 'mine_a', 'org_admin']);
  });
});

describe('the search (matchesSearch)', () => {
  const rep: ServedPosition = {
    name: 'sales_rep',
    label: '销售代表',
    _packageId: 'com.example.crm',
    _grantedPermissionSets: [{ name: 'crm_sales_user' }],
  };
  const ctx = {
    source: sourceOf(rep, PACKAGES, { position: true }),
    setLabel: (n: string) => (n === 'crm_sales_user' ? 'CRM 销售用户' : n),
  };

  it.each(['', '  ', '销售', 'SALES_REP', 'crm', 'CRM 销售用户', 'crm_sales'])('matches %j', (q) => {
    expect(matchesSearch(rep, q, ctx)).toBe(true);
  });

  it('CONTROL — a query nothing on the row contains does not match', () => {
    expect(matchesSearch(rep, '财务', ctx)).toBe(false);
  });
});

describe('the server\'s facts, read as served', () => {
  it('a count the server did not serve is unknown, never 0', () => {
    expect(holderCountOf({ name: 'a', _holderCount: 3 })).toBe(3);
    expect(holderCountOf({ name: 'a', _holderCount: 0 })).toBe(0);
    expect(holderCountOf({ name: 'a', _holderCount: null })).toBeNull();
    expect(holderCountOf({ name: 'a' })).toBeNull();
  });

  it('a row lists the server\'s grants when served, the definition\'s names otherwise', () => {
    expect(listedSetsOf({ name: 'a', permissionSets: ['x'], _grantedPermissionSets: [{ name: 'y' }, { name: 'y' }] })).toEqual(['y']);
    expect(listedSetsOf({ name: 'a', permissionSets: ['x', 'x', 3] })).toEqual(['x']);
    expect(listedSetsOf({ name: 'a', permissionSets: ['x'], _grantedPermissionSets: [] })).toEqual([]);
  });

  it('"also used by" names other non-anchor positions listing the set', () => {
    const positions: ServedPosition[] = [
      { name: 'everyone', permissionSets: ['s'] },
      { name: 'a', label: 'A', permissionSets: ['s'] },
      { name: 'b', label: 'B', permissionSets: ['s'] },
      { name: 'c', label: 'C', permissionSets: ['t'] },
    ];
    expect(otherPositionsUsing('s', 'a', positions)).toEqual(['B']);
  });

  it('a definition drops the served decorations', () => {
    expect(definitionOf({ name: 'a', label: 'A', _packageId: 'p', _holderCount: 1 })).toEqual({ name: 'a', label: 'A' });
  });
});

const row = (over: Partial<SuggestedBinding>): SuggestedBinding =>
  ({ id: 'r', anchor: 'everyone', permission_set_name: 's', package_id: 'p', status: 'pending', ...over }) as SuggestedBinding;

describe('the everyone suggestions (everyoneSuggestions)', () => {
  it('splits pending, declined and accepted; a baseline `confirmed` row is none of them', () => {
    const out = everyoneSuggestions([
      row({ id: '1', permission_set_name: 'p1' }),
      row({ id: '2', permission_set_name: 'd1', status: 'dismissed' }),
      row({ id: '3', permission_set_name: 'a1', status: 'confirmed', deployment_decision: true }),
      row({ id: '4', permission_set_name: 'b1', status: 'confirmed', deployment_decision: false }),
      row({ id: '5', permission_set_name: 'g1', anchor: 'guest' as SuggestedBinding['anchor'] }),
    ]);
    expect(out.pending.map((r) => r.id)).toEqual(['1']);
    expect(out.declined.map((r) => r.id)).toEqual(['2']);
    expect([...out.accepted.keys()]).toEqual(['a1']);
    expect(out.notInForce).toEqual([]);
  });

  it('an acceptance the server says is not in force is kept apart, and hides no other of the same name (objectstack#45238)', () => {
    const accepted = { permission_set_name: 'a1', status: 'confirmed' as const, deployment_decision: true };
    const out = everyoneSuggestions([
      row({ ...accepted, id: '1', in_force: true }),
      row({ ...accepted, id: '2', package_id: 'q', in_force: false }),
    ]);
    expect(out.accepted.get('a1')?.id).toBe('1');
    expect(out.notInForce.map((r) => r.id)).toEqual(['2']);
  });
});

describe('a generated name (generatedPositionName)', () => {
  it.each(['Regional Manager', '华东区域经理', 'East 区域 Manager 2', '  ', 'Ärzte'])('%j yields a valid name', (label) => {
    const name = generatedPositionName(label, () => 0.5);
    expect(name.startsWith('position_')).toBe(true);
    expect(isValidPositionName(name)).toBe(true);
  });

  it('ASCII words are kept, lower-cased', () => {
    expect(generatedPositionName('Regional Manager')).toBe('position_regional_manager');
  });

  it('CONTROL — the name rule refuses what the server refuses', () => {
    for (const bad of ['1abc', 'Abc', 'a-b', '', '岗位']) expect(isValidPositionName(bad), bad).toBe(false);
  });

  it('refuses the create address as a name, and only it', () => {
    expect(isValidPositionName(NEW_POSITION_SEGMENT)).toBe(false);
    for (const ok of ['news', 'new_hire', 'renew']) expect(isValidPositionName(ok), ok).toBe(true);
  });
});

describe('one set\'s summary groups (objectGrantGroups)', () => {
  it('groups objects by the capabilities granted, in the set\'s order, and leaves out empty rows', () => {
    expect(
      objectGrantGroups({
        name: 's',
        objects: {
          account: { allowRead: true, allowCreate: true, allowEdit: true },
          contact: { allowRead: true, allowCreate: true, allowEdit: true },
          note: { allowRead: true },
          audit: { allowRead: false },
        },
      }),
    ).toEqual([
      { objects: ['account', 'contact'], ops: ['read', 'create', 'edit'] },
      { objects: ['note'], ops: ['read'] },
    ]);
  });

  // objectstack#42594 — export is a capability the summary names, after the other four.
  it('names export, so a set granting it does not read like one that does not', () => {
    expect(
      objectGrantGroups({
        name: 's',
        objects: {
          inquiry: { allowRead: true, allowEdit: true, allowExport: true },
          contact: { allowRead: true, allowExport: true },
          note: { allowRead: true },
        },
      }),
    ).toEqual([
      { objects: ['inquiry'], ops: ['read', 'edit', 'export'] },
      { objects: ['contact'], ops: ['read', 'export'] },
      { objects: ['note'], ops: ['read'] },
    ]);
  });

  it('names the delete of one\'s own records, unless the set deletes every record (objectstack#40588)', () => {
    expect(
      objectGrantGroups({
        name: 's',
        objects: {
          leave: { allowRead: true, allowDeleteOwn: true },
          account: { allowRead: true, allowDelete: true, allowDeleteOwn: true },
        },
      }),
    ).toEqual([
      { objects: ['leave'], ops: ['read', 'deleteOwn'] },
      { objects: ['account'], ops: ['read', 'delete'] },
    ]);
  });
});

// ─── objectstack#41800 — an app's position adjusted in place ────────────────

describe('the adjustable predicate (isAdjustableSource)', () => {
  it('answers true only for an app position and a caller who may author', () => {
    expect(isAdjustableSource({ kind: 'app', app: 'CRM' }, true)).toBe(true);
    expect(isAdjustableSource({ kind: 'app', app: 'CRM' }, false)).toBe(false);
    for (const kind of ['builtin', 'platform', 'own'] as const) {
      expect(isAdjustableSource({ kind }, true)).toBe(false);
      expect(isAdjustableSource({ kind }, false)).toBe(false);
    }
  });

  it('is a separate question from editable: an app position is adjustable, never editable', () => {
    expect(isEditableSource({ kind: 'app', app: 'CRM' })).toBe(false);
    expect(isEditableSource({ kind: 'own' })).toBe(true);
    expect(isAdjustableSource({ kind: 'own' }, true)).toBe(false);
  });
});

const ADJ: PositionAdjustment = {
  status: 'adjusted',
  adjusted: true,
  addedSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }],
  removedSets: ['crm_export'],
  appPermissionSets: ['crm_sales_user', 'crm_export'],
};

describe('the served adjustment (adjustmentOf, adjustedSetRows, appDefaultDifferences)', () => {
  it('reads `_adjustment` as served, and none when the server serves none', () => {
    expect(adjustmentOf({ name: 'x', _adjustment: { ...ADJ } })).toEqual(ADJ);
    expect(adjustmentOf({ name: 'x' })).toBeNull();
    expect(adjustmentOf({ name: 'x', _adjustment: { status: 'weird' } })).toBeNull();
    expect(adjustmentOf({ name: 'x', _adjustment: { status: 'unreadable', adjusted: true } })?.adjusted).toBe(true);
  });

  it('lists the app sets less the removed, in the app order, then the added', () => {
    expect(adjustedSetRows(ADJ)).toEqual([
      { name: 'crm_sales_user', origin: 'app' },
      { name: 'showcase_contributor', origin: 'added', package: 'com.example.showcase' },
    ]);
  });

  it('compares with the app default: only the sets that differ, in two columns', () => {
    expect(appDefaultDifferences(ADJ)).toEqual([
      { name: 'crm_export', now: false, appDefault: true },
      { name: 'showcase_contributor', now: true, appDefault: false },
    ]);
    expect(appDefaultDifferences({ ...ADJ, addedSets: [], removedSets: [] })).toEqual([]);
  });

  it('the adjust line: an added set the app default grants too is no difference; others still read added and removed', () => {
    const equal = { ...ADJ, addedSets: [...ADJ.addedSets, { name: 'crm_sales_user', package: 'com.example.crm' }] };
    expect(appDefaultDiffSummary(equal)).toEqual({ added: ['showcase_contributor'], removed: ['crm_export'] });
    expect(appDefaultDiffSummary(ADJ)).toEqual({ added: ['showcase_contributor'], removed: ['crm_export'] });
    expect(appDefaultDiffSummary({ ...ADJ, addedSets: [{ name: 'crm_sales_user' }], removedSets: [] })).toEqual({ added: [], removed: [] });
  });
});

describe('the row an adjustment writes (nextExtension, extensionBodyOf)', () => {
  it('S10 — adds a set with its package and the app version as basedOn', () => {
    expect(nextExtension(null, 'crm_sales_rep', { kind: 'add', name: 'showcase_contributor', package: 'com.example.showcase' }, '4.0.0')).toEqual({
      extend: 'crm_sales_rep',
      addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }],
      basedOn: '4.0.0',
    });
  });

  it('S12 — removes the app set; restoring it takes it off removeSets', () => {
    const removed = nextExtension(null, 'crm_finance_approver', { kind: 'remove-app', name: 'crm_sales_user' }, '4.0.0');
    expect(removed).toEqual({ extend: 'crm_finance_approver', removeSets: ['crm_sales_user'], basedOn: '4.0.0' });
    expect(nextExtension(removed, 'crm_finance_approver', { kind: 'restore-app', name: 'crm_sales_user' }, '4.0.0')).toBeNull();
  });

  it('S14 and an emptied row: no row to keep (the server refuses an empty one), so the row is deleted', () => {
    const row = { extend: 'p', addSets: [{ name: 'a' }], removeSets: ['b'] };
    expect(nextExtension(row, 'p', { kind: 'restore-all' }, '1.0.0')).toBeNull();
    expect(nextExtension({ extend: 'p', addSets: [{ name: 'a' }] }, 'p', { kind: 'drop-added', name: 'a' }, null)).toBeNull();
  });

  it('keeps the rest of the row as authored and never duplicates an entry', () => {
    const row = { extend: 'p', addSets: [{ name: 'a', package: 'x' }], removeSets: ['b'], basedOn: '1.0.0' };
    expect(nextExtension(row, 'p', { kind: 'add', name: 'a', package: 'x' }, null)).toEqual(row);
    expect(nextExtension(row, 'p', { kind: 'remove-app', name: 'c' }, '2.0.0')).toEqual({
      extend: 'p',
      addSets: [{ name: 'a', package: 'x' }],
      removeSets: ['b', 'c'],
      basedOn: '2.0.0',
    });
  });

  it('reads a stored row back to the declared keys only: the stamped name and decorations are dropped', () => {
    expect(
      extensionBodyOf({ extend: 'p', name: 'p', addSets: [{ name: 'a', package: 'x' }], _packageId: 'y.custom', _storedRow: true }, 'p'),
    ).toEqual({ extend: 'p', addSets: [{ name: 'a', package: 'x' }] });
    expect(extensionBodyOf(null, 'p')).toBeNull();
  });

  it('predicts the sets after a change and says what it adds and removes', () => {
    const before = adjustedSetRows(ADJ);
    const after = rowsAfter(ADJ, { kind: 'restore-app', name: 'crm_export' });
    expect(after.map((r) => r.name)).toEqual(['crm_sales_user', 'crm_export', 'showcase_contributor']);
    expect(changeSummary(before, after)).toEqual({ added: ['crm_export'], removed: [] });
    expect(changeSummary(before, rowsAfter(ADJ, { kind: 'restore-all' }))).toEqual({
      added: ['crm_export'],
      removed: ['showcase_contributor'],
    });
  });
});

describe('the supplemental set (S11)', () => {
  it('is named position_ + the position + _extra', () => {
    expect(supplementalSetName('crm_sales_manager')).toBe('position_crm_sales_manager_extra');
  });

  it('adds a single permission: the operations, read implied, the scope on read and on write', () => {
    expect(withSinglePermission(undefined, { object: 'crm_opportunity', ops: ['read'], scope: 'org' })).toEqual({
      crm_opportunity: { allowRead: true, readScope: 'org' },
    });
    expect(
      withSinglePermission({ crm_account: { allowRead: true } }, { object: 'crm_opportunity', ops: ['delete'], scope: 'own' }),
    ).toEqual({
      crm_account: { allowRead: true },
      crm_opportunity: { allowRead: true, allowDelete: true, readScope: 'own', writeScope: 'own' },
    });
  });

  it('a later single permission on the same object extends it, never takes a grant away', () => {
    const first = withSinglePermission(undefined, { object: 'o', ops: ['edit'], scope: null });
    expect(withSinglePermission(first, { object: 'o', ops: ['export'], scope: null })).toEqual({
      o: { allowRead: true, allowEdit: true, allowExport: true },
    });
  });

  it('reads the single permissions back, and removes one object', () => {
    const set: ServedPermissionSet = { name: 's', objects: { o: { allowRead: true, allowExport: true, readScope: 'org' }, p: {} } };
    expect(singlePermissionsOf(set)).toEqual([{ object: 'o', ops: ['read', 'export'], scope: 'org' }]);
    expect(withoutObject(set.objects, 'o')).toEqual({ p: {} });
  });
});

describe('the delegated administrators who lose reach (delegatesLosingReach, ADR-0168 M3)', () => {
  const SHOWCASE = 'com.example.showcase';
  const sets: ServedPermissionSet[] = [
    { name: 'showcase_contributor', _packageId: SHOWCASE },
    { name: 'showcase_manager', _packageId: SHOWCASE },
    { name: 'showcase_auditor', _packageId: SHOWCASE },
    {
      name: 'showcase_field_ops_delegate',
      _packageId: SHOWCASE,
      adminScope: {
        businessUnit: 'Field Operations',
        manageAssignments: true,
        assignablePermissionSets: ['showcase_contributor', 'showcase_manager'],
      },
    },
    { name: 'no_assign_delegate', _packageId: SHOWCASE, adminScope: { businessUnit: 'X', assignablePermissionSets: [] } },
  ];
  const app = (names: string[]) => names.map((name) => ({ name, origin: 'app' as const }));

  it('names a delegate whose allowlist covered the position and no longer does', () => {
    const before = distributedSetsOf(app(['showcase_contributor']), SHOWCASE, sets);
    const after = distributedSetsOf(
      [...app(['showcase_contributor']), { name: 'showcase_auditor', origin: 'added', package: SHOWCASE }],
      SHOWCASE,
      sets,
    );
    expect(delegatesLosingReach(before, after, sets)).toEqual([
      { delegateSet: 'showcase_field_ops_delegate', offList: ['showcase_auditor'] },
    ]);
  });

  it('names none when the added set is on the list, or the delegate had no reach before', () => {
    const before = distributedSetsOf(app(['showcase_contributor']), SHOWCASE, sets);
    const onList = distributedSetsOf([...app(['showcase_contributor', 'showcase_manager'])], SHOWCASE, sets);
    expect(delegatesLosingReach(before, onList, sets)).toEqual([]);
    const outOfReach = distributedSetsOf(app(['showcase_auditor']), SHOWCASE, sets);
    expect(delegatesLosingReach(outOfReach, [...outOfReach, { name: 'x', package: null }], sets)).toEqual([]);
  });

  it('judges the holder: the allowlisted name read from another package is off the list', () => {
    const before = distributedSetsOf(app(['showcase_contributor']), SHOWCASE, sets);
    const after = [...before, { name: 'showcase_manager', package: 'com.objectstack.organization-customization' }];
    expect(delegatesLosingReach(before, after, sets)).toEqual([
      { delegateSet: 'showcase_field_ops_delegate', offList: ['showcase_manager'] },
    ]);
  });
});

describe('why a position has no people count, by its kind (peopleCountReasonOf)', () => {
  it('the guest anchor, the platform administrator and every other position each have their own reason', () => {
    expect(peopleCountReasonOf('guest')).toBe('guest');
    expect(peopleCountReasonOf('platform_admin')).toBe('platform');
    for (const name of ['everyone', 'org_admin', 'sales_rep', 'platform_admin_x']) {
      expect(peopleCountReasonOf(name), name).toBe('unknown');
    }
  });
});

describe('which positions the organization assigns (isAssignedPosition)', () => {
  it('neither audience anchor nor any built-in identity; every other position', () => {
    for (const name of ['everyone', 'guest', 'platform_admin', 'org_owner', 'org_admin', 'org_member', 'org_external']) {
      expect(isAssignedPosition(name), name).toBe(false);
    }
    for (const name of ['sales_rep', 'region_mgr', 'platform_admin_x']) expect(isAssignedPosition(name), name).toBe(true);
  });
});

/**
 * objectstack#42249 — the organization identities are held through each
 * member's role, so the server refuses an assignment row naming one: they are
 * the spec's built-in identity names, matched exactly, never by an `org_`
 * prefix an administrator's own position may also carry.
 */
describe('[#42249] the built-in identities are the spec constant, matched exactly', () => {
  it('every name the spec declares, and nothing else', () => {
    for (const name of BUILTIN_IDENTITY_NAMES) {
      expect(isBuiltinIdentityPosition(name), name).toBe(true);
      expect(isAssignedPosition(name), name).toBe(false);
    }
    expect([...BUILTIN_IDENTITY_NAMES].sort()).toEqual(['org_admin', 'org_external', 'org_member', 'org_owner', 'platform_admin']);
  });

  it('CONTROL — a position an administrator named with the same prefix is assigned', () => {
    for (const name of ['org_desk', 'org_admin_east', 'Org_admin', 'org_owners']) {
      expect(isBuiltinIdentityPosition(name), name).toBe(false);
      expect(isAssignedPosition(name), name).toBe(true);
    }
  });
});
