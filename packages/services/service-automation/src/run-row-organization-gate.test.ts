// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { bindRunRowOrganizationGate, runRowsWhere } from './run-row-organization-gate.js';

const person = (...organizations: string[]) => ({ userId: 'u1', accessible_org_ids: organizations });

describe('who reads a run\'s row is a member of its organization', () => {
  const bound: Array<{ fn: (opCtx: any, next: () => Promise<void>) => unknown; options: unknown }> = [];
  bindRunRowOrganizationGate({ registerMiddleware: (fn, options) => { bound.push({ fn, options }); } });
  const read = async (operation: string, where: unknown, context: unknown) => {
    const opCtx = { operation, ast: { where }, context };
    let went = 0;
    await bound[0]!.fn(opCtx, async () => { went++; });
    expect(went).toBe(1);
    return opCtx.ast.where;
  };

  it('is bound to the run object alone', () => {
    expect(bound.map((b) => b.options)).toEqual([{ object: 'sys_automation_run' }]);
  });

  it.each(['find', 'findOne', 'count', 'aggregate'])('adds the membership condition to a `%s`, beside the read\'s own', async (operation) => {
    const context = person('org-a', 'org-b');
    const member = runRowsWhere(context);
    expect(member).toEqual({ $and: [{ $or: [{ organization_id: { $in: ['org-a', 'org-b'] } }, { organization_id: null }] }] });
    expect(await read(operation, { flow_name: 'f' }, context)).toEqual({ $and: [{ flow_name: 'f' }, member] });
    expect(await read(operation, undefined, context)).toEqual(member);
  });

  it('serves a member of no organization no row, one that names none included', async () => {
    expect(await read('find', undefined, person())).toEqual({ id: '__no_member_organization__' });
  });

  it('leaves the system, platform standing and a context that names no person as they are', async () => {
    for (const context of [{ isSystem: true }, { ...person(), posture: 'PLATFORM_ADMIN' }, {}, undefined]) {
      expect(await read('find', { id: 'r' }, context)).toEqual({ id: 'r' });
    }
  });

  it('leaves a write as it is', async () => {
    expect(await read('update', { id: 'r' }, person('org-a'))).toEqual({ id: 'r' });
  });
});
