// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38665 step 0a-3b] The approver-directory declarations and the
 * package-scoped refusals moved out of `approval-service.ts` into
 * `approval-service/approver-directory.ts` and
 * `approval-service/package-scoped-refusal.ts`. These pins drive each moved
 * helper through its own module, and pin that the service file still exports
 * the class it exported before, as the same value.
 */

import { describe, expect, it } from 'vitest';
import type { PackageScopedRefusal } from '@objectstack/core';
import { ORGANIZATION_ADMIN_GRANTS } from '@objectstack/spec/identity';
import * as service from './approval-service.js';
import {
  ADMIN_RESCUE_GROUP,
  APPROVER_EXPRESSION_ROOTS,
  ApproverDirectoryUnreadableError,
  crossOrgFilterReadFailure,
  DIRECTORY_REFUSING_APPROVER_TYPES,
  GRAPH_APPROVER_TYPES,
  holderReadRefusal,
  holdsTenantAdminRung,
  PERSON_APPROVER_TYPES,
} from './approval-service/approver-directory.js';
import {
  isWithdrawnRequestFlow,
  packageScopedRefusalOf,
  refusalRemedy,
  withdrawnRequestFlowRefusal,
} from './approval-service/package-scoped-refusal.js';

const refused: PackageScopedRefusal = {
  status: 'refused',
  reason: 'ambiguous',
  type: 'queue',
  name: 'support',
  callerPackageId: 'pkg_a',
  candidates: [],
  message: 'The queue name "support" is held by two packages.',
} as unknown as PackageScopedRefusal;

describe('approval-service.ts keeps its exports after the move', () => {
  it('re-exports the same ApproverDirectoryUnreadableError class', () => {
    expect(service.ApproverDirectoryUnreadableError).toBe(ApproverDirectoryUnreadableError);
  });
});

describe('approver-directory.ts', () => {
  it('a failed holder read refuses with the scope, the driver reason and the error as cause', () => {
    const cause = new Error('connection reset');
    const err = holderReadRefusal('team members of team t1', cause);
    expect(err.message).toMatch(/^\[approvals\] team members of team t1 could not be read: connection reset\. /);
    expect((err as Error & { cause?: unknown }).cause).toBe(cause);
    expect(holderReadRefusal('x', 'plain').message).toContain('could not be read: plain.');
  });

  it('a failed cross-organization filter read names both organizations and the reason', () => {
    const text = crossOrgFilterReadFailure('org_dir', 'org_req', new Error('boom'));
    expect(text).toContain("organization 'org_dir'");
    expect(text).toContain("organization 'org_req'");
    expect(text.endsWith('could not be read: boom.')).toBe(true);
  });

  it('a failed directory read refuses the node, retryable, naming the approver and the read', () => {
    const err = new ApproverDirectoryUnreadableError({
      type: 'team', value: 't1', organizationId: 'org_1', failedRead: 'the team members read failed',
    });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('ApproverDirectoryUnreadableError');
    expect(err.message.startsWith("APPROVER_DIRECTORY_UNREADABLE: approver 'team:t1' could not be expanded in organization 'org_1'"))
      .toBe(true);
    expect(err.message).toContain('the team members read failed.');
    expect(err.retryable).toBe(true);
    expect([err.approverType, err.approverValue, err.failedRead]).toEqual(['team', 't1', 'the team members read failed']);
  });

  it('a refused package-scoped name is not retryable and carries the refusal remedy', () => {
    const cause = Object.assign(new Error('refused'), { refusal: refused });
    const err = new ApproverDirectoryUnreadableError({
      type: 'queue', value: 'support', organizationId: null, failedRead: 'x', cause,
    });
    expect(err.retryable).toBe(false);
    expect(err.message).toContain('because its name was refused (ADR-0150 D3, ambiguous)');
    expect(err.message).toContain(refusalRemedy(refused));
    expect((err as Error & { cause?: unknown }).cause).toBe(cause);
  });

  it('an expression approver is named by its resolveAs and value', () => {
    const err = new ApproverDirectoryUnreadableError({
      type: 'position', value: 'mgr', organizationId: undefined, failedRead: 'read failed.', expression: 'vars.p',
    });
    expect(err.message).toContain("approver 'expression' (resolveAs 'position', value 'mgr')");
    expect(err.message).toContain('read failed. ');
  });

  it('the organization-administrator rung is held only through the organization-admin grants', () => {
    expect(holdsTenantAdminRung({}, { permissions: [ORGANIZATION_ADMIN_GRANTS[0]] })).toBe(true);
    expect(holdsTenantAdminRung({}, { permissions: ['some_other_set'] })).toBe(false);
    expect(holdsTenantAdminRung({}, {})).toBe(false);
  });

  it('the approver-type sets and roots hold what the service reads them for', () => {
    expect([...DIRECTORY_REFUSING_APPROVER_TYPES].sort()).toEqual(['position', 'queue', 'team']);
    expect([...PERSON_APPROVER_TYPES].sort()).toEqual(['field', 'manager']);
    expect(GRAPH_APPROVER_TYPES.has('field')).toBe(false);
    expect(GRAPH_APPROVER_TYPES.has('manager')).toBe(false);
    expect(GRAPH_APPROVER_TYPES.has('team')).toBe(true);
    expect([...APPROVER_EXPRESSION_ROOTS].sort()).toEqual(['current', 'trigger', 'vars']);
    expect(ADMIN_RESCUE_GROUP).toBe('#0');
  });
});

describe('package-scoped-refusal.ts', () => {
  it('reads a refusal off a rejection by its shape, and nothing else', () => {
    expect(packageScopedRefusalOf({ refusal: refused })).toBe(refused);
    expect(packageScopedRefusalOf({ refusal: { ...refused, status: 'resolved' } })).toBeUndefined();
    expect(packageScopedRefusalOf({ refusal: { status: 'refused', message: 'm' } })).toBeUndefined();
    expect(packageScopedRefusalOf(new Error('x'))).toBeUndefined();
    expect(packageScopedRefusalOf(null)).toBeUndefined();
  });

  it('names a remedy for the package the step was read from, or for the environment', () => {
    expect(refusalRemedy(refused)).toContain("resolves from package 'pkg_a'");
    expect(refusalRemedy({ ...refused, callerPackageId: null } as unknown as PackageScopedRefusal))
      .toMatch(/^Running the flow again changes nothing until the name resolves: leave one holder/);
  });

  it('recognises a withdrawn request flow and refuses it naming every holder', () => {
    const withdrawn = { withdrawnPackageId: 'pkg_old', holders: [null, 'pkg_new'] };
    expect(isWithdrawnRequestFlow(withdrawn)).toBe(true);
    expect(isWithdrawnRequestFlow({ holders: [] })).toBe(false);
    expect(isWithdrawnRequestFlow(undefined)).toBe(false);
    const out = withdrawnRequestFlowRefusal('expense_flow', withdrawn);
    expect(out).toMatchObject({
      status: 'refused', reason: 'not-held-by-qualifier', type: 'flow', name: 'expense_flow', callerPackageId: 'pkg_old',
      candidates: [{ kind: 'environment' }, { kind: 'package', packageId: 'pkg_new' }],
    });
    expect(out.message).toContain('install package "pkg_old" again');
  });
});
