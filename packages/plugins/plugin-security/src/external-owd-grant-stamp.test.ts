// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling of record 6355206139, letter B] What counts as a held grant's RLS
 * speaking for an object, for the EXTERNAL OWD seam — and what does not: the
 * object's own declared default, the platform's ownership floor, a `check`-only
 * policy, and (for a read) a write-class predicate.
 */

import { describe, it, expect } from 'vitest';
import { PermissionSetSchema, type PermissionSet, type RowLevelSecurityPolicy } from '@objectstack/spec/security';
import { EXTERNAL_READ_GRANT_KEY, EXTERNAL_WRITE_GRANT_KEY } from '@objectstack/core';
import { declaresAllRecords, externalGrantHolder, externalGrantPatch, grantRowPolicySpeaks, stampExternalGrant } from './external-owd-grant-stamp.js';
import { objectDefaultRowScopePolicy } from './object-default-row-scope.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { humanBaselineFor, holdsExternalPosition } from './external-baseline.js';
import { PermissionEvaluator } from './permission-evaluator.js';

const policy = (over: Partial<RowLevelSecurityPolicy>): RowLevelSecurityPolicy =>
  ({ name: 'p', object: 'po', operation: 'select', using: "supplier == 's1'", ...over }) as RowLevelSecurityPolicy;

/** A collector answering per RLS operation, as Layer 1's collection would. */
const collector = (byOp: Record<string, RowLevelSecurityPolicy[]>) => (op: string) => byOp[op] ?? [];

const floorOf = (name: 'owner_only_writes' | 'owner_only_deletes') => {
  const set = defaultPermissionSets.find((s) => s.name === 'external_default')!;
  return (set.rowLevelSecurity ?? []).find((p) => p.name === name)!;
};

describe('grantRowPolicySpeaks', () => {
  it('a select predicate speaks for the read class and, as Layer 1 derives it, the write class', () => {
    const collect = collector({ select: [policy({})] });
    expect(grantRowPolicySpeaks(collect, 'read')).toBe(true);
    expect(grantRowPolicySpeaks(collect, 'write', 'update')).toBe(true);
  });

  it('a write-class predicate speaks for its write class, never for a read', () => {
    const collect = collector({ update: [policy({ operation: 'update' })] });
    expect(grantRowPolicySpeaks(collect, 'read')).toBe(false);
    expect(grantRowPolicySpeaks(collect, 'write', 'update')).toBe(true);
    expect(grantRowPolicySpeaks(collect, 'write', 'delete')).toBe(false);
  });

  it('the object’s own declared default row scope is not a grant', () => {
    const declared = objectDefaultRowScopePolicy('po', { defaultRowScope: { name: 'po_default', operation: 'select', using: "status == 'open'" } })!;
    expect(grantRowPolicySpeaks(collector({ select: [declared] }), 'read')).toBe(false);
  });

  it('the platform’s owner_only floor is not a grant, on either limb', () => {
    expect(grantRowPolicySpeaks(collector({ update: [floorOf('owner_only_writes')] }), 'write', 'update')).toBe(false);
    expect(grantRowPolicySpeaks(collector({ delete: [floorOf('owner_only_deletes')] }), 'write', 'delete')).toBe(false);
  });

  it('a check-only policy gates the post-image, not which rows are reached', () => {
    const checkOnly = { name: 'c', object: 'po', operation: 'update', check: "status != 'closed'" } as RowLevelSecurityPolicy;
    expect(grantRowPolicySpeaks(collector({ update: [checkOnly] }), 'write', 'update')).toBe(false);
  });
});

describe('the stamp', () => {
  it('names the object when a grant speaks, and removes the key when none does', () => {
    const ctx: Record<string, unknown> = { [EXTERNAL_READ_GRANT_KEY]: 'po' };
    stampExternalGrant(ctx, 'po', 'read', false);
    expect(EXTERNAL_READ_GRANT_KEY in ctx).toBe(false);
    stampExternalGrant(ctx, 'po', 'write', true);
    expect(ctx[EXTERNAL_WRITE_GRANT_KEY]).toBe('po');
  });

  it('as a patch: an external gets its stamp (undefined overwrites a carried one); an internal principal gets nothing', () => {
    const speaks = collector({ select: [policy({})] });
    const silent = collector({});
    const external = { audience: 'external', [EXTERNAL_READ_GRANT_KEY]: 'po' };
    expect(externalGrantPatch(external, 'po', 'read', speaks)).toEqual({ [EXTERNAL_READ_GRANT_KEY]: 'po' });
    expect(externalGrantPatch(external, 'po', 'read', silent)).toEqual({ [EXTERNAL_READ_GRANT_KEY]: undefined });
    expect(externalGrantPatch({ posture: 'MEMBER' }, 'po', 'read', speaks)).toEqual({});
  });
});

describe('the baseline an external resolves, named once', () => {
  it('external_default for a holder of org_external; the configured baseline for anyone else', () => {
    expect(holdsExternalPosition(['org_external', 'supplier_portal'])).toBe(true);
    expect(humanBaselineFor(['org_external'], ['member_default', 'app_default'])).toEqual(['external_default']);
    expect(humanBaselineFor(['org_member', 'everyone'], ['member_default', 'app_default'])).toEqual(['member_default', 'app_default']);
    expect(humanBaselineFor(undefined, ['member_default'])).toEqual(['member_default']);
  });

  it('external_default carries the owner_only write floor, bound to org_external', () => {
    for (const name of ['owner_only_writes', 'owner_only_deletes'] as const) {
      expect(floorOf(name)).toMatchObject({ object: '*', using: 'created_by == current_user.id', positions: ['org_external'] });
    }
  });
});

describe('whose row rules the stamp names on a delegated operation', () => {
  const own = { sets: [], context: { userId: 'agent' } };
  const person = { sets: [], context: { userId: 'x1' } };

  it('the person’s, on an object without an owner', () => {
    expect(externalGrantHolder({ unownedBusinessObject: true }, own, person)).toBe(person);
  });

  it('the principal’s own, on every other object and on an operation nobody delegated', () => {
    expect(externalGrantHolder({ unownedBusinessObject: false }, own, person)).toBe(own);
    expect(externalGrantHolder({}, own, person)).toBe(own);
    expect(externalGrantHolder({ unownedBusinessObject: true }, own, null)).toBe(own);
  });
});

describe('all-records access on an object without an owner', () => {
  const evaluator = new PermissionEvaluator();
  const unowned = { unownedBusinessObject: true, isPrivate: false };
  const setWith = (object: string, bits: Record<string, unknown>) =>
    PermissionSetSchema.parse({ name: 'crm_portal', label: 'Portal', objects: { [object]: { allowRead: true, ...bits } } });
  const ORG = { scope: 'org' } as const;
  const asks = (opClass: 'read' | 'write', sets: PermissionSet[], depths: Parameters<typeof declaresAllRecords>[5] = [ORG], meta: object = unowned) =>
    declaresAllRecords(meta, evaluator, opClass, 'po', sets, depths);

  it('View All speaks for reading only; Modify All and a declared org depth for what they name', () => {
    expect(['read', 'write'].map((c) => asks(c as 'read', [setWith('po', { viewAllRecords: true })]))).toEqual([true, false]);
    expect(['read', 'write'].map((c) => asks(c as 'read', [setWith('po', { modifyAllRecords: true })]))).toEqual([true, true]);
    expect(['read', 'write'].map((c) => asks(c as 'read', [setWith('po', { readScope: 'org' })]))).toEqual([true, false]);
    expect(['read', 'write'].map((c) => asks(c as 'read', [setWith('po', { writeScope: 'org' })]))).toEqual([false, true]);
  });

  it('a declaration on every object counts where the set grants the object no terms of its own', () => {
    expect(asks('read', [setWith('*', { viewAllRecords: true })])).toBe(true);
    expect(asks('write', [setWith('*', { viewAllRecords: true })])).toBe(false);
  });

  it('only what a set declares: where no set names the object the defaulted depth speaks for nothing', () => {
    const other = setWith('elsewhere', { viewAllRecords: true, modifyAllRecords: true });
    for (const sets of [[], [other]]) {
      expect(evaluator.getEffectiveScope('read', 'po', sets)).toBe('org');
      expect(asks('read', sets)).toBe(false);
      expect(asks('write', sets)).toBe(false);
    }
  });

  it('every depth of the operation has to reach all records, and only an object without an owner is asked', () => {
    const all = [setWith('po', { modifyAllRecords: true })];
    expect(asks('read', all, [ORG, ORG])).toBe(true);
    for (const depths of [[], [undefined], [{ scope: 'own' as const }], [ORG, { scope: 'unit' as const }]]) expect(asks('read', all, depths)).toBe(false);
    expect(asks('read', all, [ORG], { isPrivate: false })).toBe(false);
  });

  it('the baseline an external member is given declares no all-records access, on any object it names or on every object', () => {
    const baseline = defaultPermissionSets.filter((set) => humanBaselineFor(['org_external'], []).includes(set.name));
    expect(baseline.map((set) => set.name)).toEqual(['external_default']);
    for (const object of ['po', '*', ...Object.keys(baseline[0].objects ?? {})]) {
      for (const opClass of ['read', 'write'] as const) {
        expect(evaluator.getDeclaredScope(opClass, object, baseline), `${object} · ${opClass}`).not.toBe('org');
      }
    }
  });
});
