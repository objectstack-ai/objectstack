// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { countUserAssignedWork, transferUserAssignedWork, type UserWorkEngine } from './user-assigned-work.js';
import type { UserApprovalsSource } from './user-pending-approvals.js';

// [#47939] The approval requests waiting on a banned user, beside their records.

const CALLER = { userId: 'u_admin', tenantId: 'org_1' };
const USERS = [
  { id: 'u_gone', email: 'gone@example.com', banned: true },
  { id: 'u_next', email: 'next@example.com', banned: false },
];
const APPROVALS_ROW = { object: 'sys_approval_request', field: 'pending_approvers' };

/** No app object holds work here; the one read served is a user's own row. */
function engine(usersReadable = true): UserWorkEngine {
  return {
    getConfigs: () => ({}),
    count: async () => 0,
    find: async (_object, q) => {
      if (!usersReadable) throw Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED' });
      const rows = USERS.filter((u) => Object.entries(q.where).every(([k, v]) => (u as Record<string, unknown>)[k] === v));
      return typeof q.limit === 'number' ? rows.slice(0, q.limit) : rows;
    },
    update: async () => { throw new Error('the hand-over of an approval writes no row itself'); },
  };
}

/** An approvals service over `slates` (request id to whom it waits on), refusing the requests in `refused`. */
function service(slates: Record<string, string[]>, refused: string[] = []) {
  const calls: unknown[][] = [];
  const waitingOn = (ids: string[]) => Object.keys(slates).filter((id) => slates[id].some((slot) => ids.includes(slot)));
  const source = {
    countRequests: async (filter: any, context: unknown) => {
      calls.push(['count', filter, context]);
      return waitingOn(filter.approverId).length;
    },
    listRequests: async (filter: any) => waitingOn(filter.approverId)
      .slice(filter.offset, filter.offset + filter.limit).map((id) => ({ id, pending_approvers: slates[id] })),
    getRequest: async (id: string) => ({ id, status: 'pending', pending_approvers: slates[id] }),
    reassign: async (id: string, input: any, context: unknown) => {
      calls.push(['reassign', id, input, context]);
      if (refused.includes(id)) throw new Error('VALIDATION_FAILED: it names the submitter');
      // As the service does for an administrator: a `from` nobody waits under replaces everyone.
      if (!slates[id].includes(input.from)) slates[id] = [input.to];
      slates[id] = slates[id].map((slot) => (slot === input.from ? input.to : slot));
      return { request: {} };
    },
  } as unknown as UserApprovalsSource;
  return { source, calls, slates };
}

describe('[#47939] the approval requests waiting on a banned user', () => {
  it('are counted by the user id and the email of their account, as the caller', async () => {
    const { source, calls } = service({ r1: ['u_gone'], r2: ['gone@example.com'], r3: ['u_other'], r4: ['position:lead'] });
    const summary = await countUserAssignedWork(engine(), 'u_gone', CALLER, { approvals: async () => source });
    expect(summary).toMatchObject({ objects: [{ ...APPROVALS_ROW, count: 2, transferable: true }], total: 2, unreadable: [] });
    expect(calls).toEqual([['count', { status: 'pending', approverId: ['u_gone', 'gone@example.com'] }, CALLER]]);
  });

  it('a caller who may not read users still counts the requests that name the id', async () => {
    const { source } = service({ r1: ['u_gone'], r2: ['gone@example.com'] });
    const summary = await countUserAssignedWork(engine(false), 'u_gone', CALLER, { approvals: async () => source });
    expect(summary.objects).toEqual([{ ...APPROVALS_ROW, count: 1, transferable: true }]);
  });

  it('a service that cannot answer is named, never counted as none; a deployment without one names nothing', async () => {
    const broken = await countUserAssignedWork(engine(), 'u_gone', CALLER, { approvals: async () => { throw new Error('down'); } });
    expect([broken.objects, broken.unreadable]).toEqual([[], ['sys_approval_request']]);
    const unmoved = await transferUserAssignedWork(engine(), 'u_gone', 'u_next', CALLER, { approvals: async () => { throw new Error('down'); } });
    expect(unmoved).toMatchObject({ updated: 0, failed: 0, remaining: 0, unreadable: ['sys_approval_request'] });
    const absent = await countUserAssignedWork(engine(), 'u_gone', CALLER, { approvals: async () => undefined });
    expect([absent.objects, absent.unreadable]).toEqual([[], []]);
  });

  it('are handed over by reassign, each from the slot that names the user, and a refused one stays and is reported', async () => {
    const { source, calls, slates } = service({ r1: ['u_gone', 'u_other'], r2: ['gone@example.com'], r3: ['u_gone'] }, ['r3']);
    const report = await transferUserAssignedWork(engine(), 'u_gone', 'u_next', CALLER, { approvals: async () => source });
    expect(report).toMatchObject({ updated: 2, failed: 1, remaining: 1 });
    expect(report.objects).toEqual([{
      ...APPROVALS_ROW, updated: 2, failed: 1,
      failures: [{ id: 'r3', code: 'UPDATE_FAILED', message: 'VALIDATION_FAILED: it names the submitter' }],
    }]);
    expect(slates).toEqual({ r1: ['u_next', 'u_other'], r2: ['u_next'], r3: ['u_gone'] });
    expect(calls.filter(([op]) => op === 'reassign').slice(0, 2)).toEqual([
      ['reassign', 'r1', { actorId: 'u_admin', from: 'u_gone', to: 'u_next' }, CALLER],
      ['reassign', 'r2', { actorId: 'u_admin', from: 'gone@example.com', to: 'u_next' }, CALLER],
    ]);
  });

  it('a request that left the person before its turn is passed over, whoever it waits on now', async () => {
    const { source, slates } = service({ r1: ['u_gone'], r2: ['u_gone', 'u_other'] });
    const reassign = source.reassign;
    source.reassign = async (id, input, context) => {
      const done = await reassign(id, input, context);
      slates.r2 = ['u_deputy', 'u_other'];
      return done;
    };
    const report = await transferUserAssignedWork(engine(), 'u_gone', 'u_next', CALLER, { approvals: async () => source });
    expect(report).toMatchObject({ updated: 1, failed: 0, remaining: 0 });
    expect(slates).toEqual({ r1: ['u_next'], r2: ['u_deputy', 'u_other'] });
  });

  it('count toward the cap of one call, page by page, and follow the `objects` filter', async () => {
    const many = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`r${i}`, ['u_gone']]));
    const { source } = service(many);
    const approvals = async () => source;
    const none = await transferUserAssignedWork(engine(), 'u_gone', 'u_next', CALLER, { approvals, objects: ['ticket'] });
    expect([none.updated, none.remaining]).toEqual([0, 0]);
    const first = await transferUserAssignedWork(engine(), 'u_gone', 'u_next', CALLER, { approvals, rowCap: 401 });
    expect([first.updated, first.remaining]).toEqual([401, 49]);
  });
});
