// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#26180 · ruling 6429330267, letter A] Which records a pending approval step
 * lets a caller READ — `ApprovalService.pendingApproverReadGrants`, the answer
 * plugin-sharing ORs into its read filter.
 *
 * The full door (a real kernel, the security and sharing plugins, a two-step
 * flow) is pinned in dogfood's `approval-pending-approver-record-read`. What
 * only this level can state is the derivation itself and its bounds:
 *
 *  - who: a PERSON on the pending slate — the caller's user id or account
 *    email in a slot — and the override holder; a `position:` literal (a
 *    target that resolved to nobody) names no person and grants no read;
 *  - while: a decided request grants nothing, at the next read of the same
 *    request context too (a write to what the answer is read from retires it);
 *  - where: never across organizations, the platform administrator's override
 *    included (that boot is `single`, one organization, no wall to cross);
 *  - cost: a request context pays one account read and one index read for its
 *    slate, and one request read per object — never a read per record, and a
 *    caller on no slate stops after the index read, and the records a request
 *    WRITES do not add to it (#45934);
 *  - fail: a failed read is rethrown and never memoized.
 *
 * The rig is the read-gate suites' (`record-reader-opt-in.integration.test.ts`):
 * a real ObjectQL engine over better-sqlite3 and the real
 * `ApprovalsServicePlugin.start()`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { withRequestGrantRows } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { PENDING_APPROVER_READ_KEPT_MS, PENDING_APPROVER_READ_TOGETHER } from './pending-approver-read-grant.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'contract_sheet';
const OTHER = 'memo_sheet';
const PKG = 'approvals-pending-approver-read-test';
const OTHER_ORG = 'org_other';

const SYSTEM: ExecutionContext = { isSystem: true, positions: [], permissions: [] };
/** A request row as the system reads it. */
const requestRow = async (rig: Rig, where: Record<string, unknown>): Promise<any> =>
  ((await rig.engine.find('sys_approval_request', { where, context: SYSTEM } satisfies EngineQueryOptions)) as any[])[0];
/** A member of `org`, acting as themself. */
const member = (userId: string, org: string = DEFAULT_ORGANIZATION_ID) =>
  ({ userId, tenantId: org, organizationId: org, positions: [], permissions: [], posture: 'MEMBER' }) as any;

const SUBMITTER = 'u_submitter';
/** On the slate by user id. */
const BY_ID = 'u_by_id';
/** On the slate by the email their account carries. */
const BY_EMAIL = 'u_by_email';
const BY_EMAIL_ADDRESS = 'by.email@verify.test';
/** Holds position `buyer`; the slate holds only the unresolved `position:buyer` literal. */
const BUYER = 'u_buyer';
/** On no slate. */
const STRANGER = 'u_stranger';

function sheet(name: string) {
  return {
    name,
    label: name,
    fields: {
      id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
      title: { name: 'title', label: 'Title', type: 'text' as const },
    },
  };
}

/** The account table `callerAccountEmail` reads. */
const SysUser = {
  name: 'sys_user',
  label: 'User',
  managedBy: 'better-auth',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    email: { name: 'email', label: 'Email', type: 'text' as const },
  },
};

interface Rig {
  engine: ObjectQL;
  svc: ApprovalService;
  finds: string[];
}

let current: ObjectQL | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

async function boot(): Promise<Rig> {
  const engine = new ObjectQL();
  current = engine;
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  }), true);
  await engine.init();
  for (const def of [
    sheet(OBJECT), sheet(OTHER), SysUser,
    SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation,
  ]) {
    engine.registry.registerObject(def as any, PKG, PKG);
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  await engine.getDriverForObject('sys_organization')!.create('sys_organization', { id: OTHER_ORG, name: 'Other' });
  await engine.getDriverForObject('sys_user')!.create('sys_user', { id: BY_EMAIL, email: BY_EMAIL_ADDRESS });
  // A `user` approver holds a slot only when an account carries it (#27397).
  await engine.getDriverForObject('sys_user')!.create('sys_user', { id: BY_ID });

  const services: Record<string, unknown> = { objectql: engine };
  const ctx: any = {
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: () => {},
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
  };
  await new ApprovalsServicePlugin().start(ctx);

  // Every engine read of the approval tables and the account table, by table —
  // the cost the read path pays. Counted at the engine's own `find`.
  const finds: string[] = [];
  const find = engine.find.bind(engine);
  (engine as any).find = (object: string, options?: EngineQueryOptions) => {
    if (object.startsWith('sys_approval') || object === 'sys_user') finds.push(object);
    return find(object, options);
  };
  return { engine, svc: services.approvals as ApprovalService, finds };
}

/** Open one pending request on `recordId` of `object`, its slate the given approver targets. */
async function open(
  rig: Rig,
  object: string,
  recordId: string,
  approvers: Array<{ type: 'user' | 'position'; value: string }>,
  organizationId: string = DEFAULT_ORGANIZATION_ID,
): Promise<string> {
  await rig.engine.insert(object, { id: recordId, title: recordId, organization_id: organizationId }, { context: SYSTEM });
  const opened = await rig.svc.openNodeRequest({
    object, recordId, runId: `run_${recordId}`, nodeId: 'review', flowName: 'contract_review',
    config: { approvers, behavior: 'first_response' } as any,
    submitterId: SUBMITTER, record: { id: recordId, title: recordId }, organizationId,
  }, member(SUBMITTER, organizationId)) as any;
  expect(opened?.status, `request on ${recordId} is pending`).toBe('pending');
  return String(opened.id);
}

/** The grant as plain data: record id → request ids. */
async function grantsOf(rig: Rig, object: string, context: any): Promise<Record<string, string[]>> {
  return Object.fromEntries([...(await rig.svc.pendingApproverReadGrants(object, context))].map(([k, v]) => [k, [...v]]));
}

describe('pendingApproverReadGrants — the records a pending approval step lets a caller read (#26180)', () => {
  it('grants a person on the pending slate, by user id or by account email, the one record — and no one else', async () => {
    const rig = await boot();
    const byIdRequest = await open(rig, OBJECT, 'c_by_id', [{ type: 'user', value: BY_ID }]);
    const byEmailRequest = await open(rig, OBJECT, 'c_by_email', [{ type: 'user', value: BY_EMAIL_ADDRESS }]);
    await open(rig, OBJECT, 'c_position', [{ type: 'position', value: 'buyer' }]);

    expect(await grantsOf(rig, OBJECT, member(BY_ID))).toEqual({ c_by_id: [byIdRequest] });
    expect(await grantsOf(rig, OBJECT, member(BY_EMAIL))).toEqual({ c_by_email: [byEmailRequest] });
    // The submitter, a stranger: on no slate.
    expect(await grantsOf(rig, OBJECT, member(SUBMITTER))).toEqual({});
    expect(await grantsOf(rig, OBJECT, member(STRANGER))).toEqual({});
    // A `position:` literal names no person: the holder may decide it, but
    // the read is the resolved person's alone.
    const positionRow = await requestRow(rig, { record_id: 'c_position' });
    expect(String(positionRow.pending_approvers)).toBe('position:buyer');
    expect(await grantsOf(rig, OBJECT, { ...member(BUYER), positions: ['buyer'] })).toEqual({});
    // Another object's records are never granted by this one's requests.
    expect(await grantsOf(rig, OTHER, member(BY_ID))).toEqual({});
    // No user, a system context: nothing to grant (system reads are unscoped anyway).
    expect(await grantsOf(rig, OBJECT, { positions: [], permissions: [] })).toEqual({});
    expect(await grantsOf(rig, OBJECT, SYSTEM)).toEqual({});
  });

  it('grants the override holder every pending record of the object in their organization', async () => {
    const rig = await boot();
    const a = await open(rig, OBJECT, 'c_a', [{ type: 'user', value: BY_ID }]);
    const b = await open(rig, OBJECT, 'c_b', [{ type: 'user', value: BY_EMAIL_ADDRESS }]);
    const tenantAdmin = { ...member('u_admin'), posture: 'TENANT_ADMIN', permissions: ['organization_admin_no_bypass'] };
    expect(await grantsOf(rig, OBJECT, tenantAdmin)).toEqual({ c_a: [a], c_b: [b] });
  });

  it('ends with the step: a decided request grants nothing, on the same request context too', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_decided', [{ type: 'user', value: BY_ID }]);
    const ctx = member(BY_ID);
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_decided: [request] });

    await rig.svc.decideNode(request, { decision: 'approve', actorId: BY_ID }, member(BY_ID));
    const row = await requestRow(rig, { id: request });
    expect(row.status).toBe('approved');
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
    expect(await grantsOf(rig, OBJECT, member(BY_ID))).toEqual({});

    const rejected = await open(rig, OBJECT, 'c_rejected', [{ type: 'user', value: BY_ID }]);
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_rejected: [rejected] });
    await rig.svc.decideNode(rejected, { decision: 'reject', actorId: BY_ID }, member(BY_ID));
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
  });

  it('never crosses an organization — the platform administrator\'s override included', async () => {
    const rig = await boot();
    const there = await open(rig, OBJECT, 'c_there', [{ type: 'user', value: BY_ID }], OTHER_ORG);
    const row = await requestRow(rig, { id: there });
    expect(row.organization_id, 'the request lives in the other organization').toBe(OTHER_ORG);

    // The same person, acting in their default organization: nothing.
    expect(await grantsOf(rig, OBJECT, member(BY_ID))).toEqual({});
    // …and in the request's own organization: the record.
    expect(await grantsOf(rig, OBJECT, member(BY_ID, OTHER_ORG))).toEqual({ c_there: [there] });
    // The platform administrator may DECIDE across the wall; the read stays home.
    const platformAdmin = { ...member('u_platform'), posture: 'PLATFORM_ADMIN' };
    expect(await grantsOf(rig, OBJECT, platformAdmin)).toEqual({});
    // An org-less caller reaches only org-less requests.
    expect(await grantsOf(rig, OBJECT, { userId: BY_ID, positions: [], permissions: [] })).toEqual({});
  });

  it('costs one account read and one index read per request context, plus one request read per object — never per record', async () => {
    const rig = await boot();
    const r1 = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const r2 = await open(rig, OBJECT, 'c_2', [{ type: 'user', value: BY_ID }]);

    const ctx = member(BY_ID);
    rig.finds.length = 0;
    for (let i = 0; i < 5; i++) expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [r1], c_2: [r2] });
    expect(await grantsOf(rig, OTHER, ctx)).toEqual({});
    expect(rig.finds).toEqual(['sys_user', 'sys_approval_approver', 'sys_approval_request', 'sys_approval_request']);

    // A caller on no slate stops after the index read, for every object.
    const stranger = member(STRANGER);
    rig.finds.length = 0;
    await grantsOf(rig, OBJECT, stranger);
    await grantsOf(rig, OTHER, stranger);
    expect(rig.finds).toEqual(['sys_user', 'sys_approval_approver']);
  });

  it('rethrows a failed read and never memoizes it', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_fault', [{ type: 'user', value: BY_ID }]);
    const ctx = member(BY_ID);
    const find = (rig.engine as any).find;
    let failNext = true;
    (rig.engine as any).find = (object: string, options?: EngineQueryOptions) => {
      if (object === 'sys_approval_approver' && failNext) {
        failNext = false;
        return Promise.reject(new Error('store unavailable'));
      }
      return find(object, options);
    };
    await expect(rig.svc.pendingApproverReadGrants(OBJECT, ctx)).rejects.toThrow('store unavailable');
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_fault: [request] });
  });
});

/**
 * [#45934] How long an answer is held, and for whom. Held per execution context
 * and dropped by every engine write, one save of a document asked again for
 * each hook it ran as the user and after each row it wrote. Now it is held for
 * the inbound request, and dropped by a write to an object it is read from.
 */
describe('pendingApproverReadGrants — a held answer stands until something it is read from is written (#45934)', () => {
  const ASKED = { slate: ['sys_user', 'sys_approval_approver', 'sys_approval_request'], override: ['sys_approval_request'] };
  const admin = () => ({ ...member('u_admin'), posture: 'TENANT_ADMIN', permissions: ['organization_admin_no_bypass'] });
  /** Write one record that is no approval's. */
  const line = (rig: Rig, id: string, context: any = SYSTEM) =>
    rig.engine.insert(OTHER, { id, title: id, organization_id: DEFAULT_ORGANIZATION_ID }, { context });

  it.each([1, 10])('a save of %i lines asks once, for an approver and for the override holder', async (lines) => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    for (const [ctx, asked] of [[member(BY_ID), ASKED.slate], [admin(), ASKED.override]] as const) {
      rig.finds.length = 0;
      for (let i = 0; i < lines; i++) {
        expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
        await line(rig, `l_${ctx.userId}_${i}`);
        await rig.engine.update(OTHER, { id: `l_${ctx.userId}_${i}`, title: 'again' }, { context: SYSTEM });
      }
      expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
      expect(rig.finds).toEqual(asked);
    }
  });

  it('one request asks once for one reader, whichever context object the reading hook was given', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    rig.finds.length = 0;
    await withRequestGrantRows(async () => {
      for (let i = 0; i < 5; i++) {
        expect(await grantsOf(rig, OBJECT, member(BY_ID))).toEqual({ c_1: [request] });
        await line(rig, `l_${i}`);
      }
      expect(rig.finds).toEqual(ASKED.slate);

      // Another reader, organization or standing is another answer.
      expect(await grantsOf(rig, OBJECT, member(STRANGER))).toEqual({});
      expect(await grantsOf(rig, OBJECT, member(BY_ID, OTHER_ORG))).toEqual({});
      expect(await grantsOf(rig, OBJECT, { ...admin(), userId: STRANGER })).toEqual({ c_1: [request] });
      expect(await grantsOf(rig, OBJECT, member(STRANGER))).toEqual({});

      await rig.svc.decideNode(request, { decision: 'approve', actorId: BY_ID }, member(BY_ID));
      expect(await grantsOf(rig, OBJECT, member(BY_ID))).toEqual({});
    });
    // The next request, and work outside one, ask for themselves.
    rig.finds.length = 0;
    await withRequestGrantRows(() => grantsOf(rig, OBJECT, member(BY_ID)));
    await grantsOf(rig, OBJECT, member(BY_ID));
    await grantsOf(rig, OBJECT, member(BY_ID));
    expect(rig.finds.filter((o) => o === 'sys_approval_approver')).toHaveLength(3);
  });

  it('a request opened or decided meanwhile is met at the next read, by the override holder too', async () => {
    const rig = await boot();
    const ctx = admin();
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
    await rig.svc.decideNode(request, { decision: 'approve', actorId: BY_ID }, member(BY_ID));
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
  });

  it('a slate that stops naming the caller, by row or by account email, stops granting at the next read', async () => {
    const rig = await boot();
    const byId = await open(rig, OBJECT, 'c_by_id', [{ type: 'user', value: BY_ID }]);
    const byEmail = await open(rig, OBJECT, 'c_by_email', [{ type: 'user', value: BY_EMAIL_ADDRESS }]);
    const [idCtx, emailCtx] = [member(BY_ID), member(BY_EMAIL)];
    expect(await grantsOf(rig, OBJECT, idCtx)).toEqual({ c_by_id: [byId] });
    expect(await grantsOf(rig, OBJECT, emailCtx)).toEqual({ c_by_email: [byEmail] });

    await rig.engine.delete('sys_approval_approver', { where: { request_id: byId }, multi: true, context: SYSTEM } as any);
    expect(await grantsOf(rig, OBJECT, idCtx)).toEqual({});
    await rig.engine.update('sys_user', { id: BY_EMAIL, email: 'moved@verify.test' }, { context: SYSTEM });
    expect(await grantsOf(rig, OBJECT, emailCtx)).toEqual({});
  });

  it('a caller whose standing changes on the same context is asked about again', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const ctx = admin();
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
    ctx.posture = 'MEMBER';
    ctx.permissions = [];
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
  });

  it('holds nothing read while a write to a request is in flight, from inside the write', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const ctx = admin();
    const during: Array<Record<string, string[]>> = [];
    rig.engine.registerHook('beforeUpdate', async () => { during.push(await grantsOf(rig, OBJECT, ctx)); }, { object: 'sys_approval_request' } as any);
    await rig.engine.update('sys_approval_request', { id: request, status: 'approved' }, { context: SYSTEM });
    expect(during, 'the row was still pending then').toEqual([{ c_1: [request] }]);
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
  });

  it('holds nothing read in a transaction that wrote a request, whichever way it ends', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const ctx = admin();
    const decide = (status: string) => rig.engine.update('sys_approval_request', { id: request, status }, { context: SYSTEM });

    await expect(rig.engine.transaction(async () => {
      await decide('approved');
      expect(await grantsOf(rig, OBJECT, ctx), 'the unit reads its own write').toEqual({});
      throw new Error('undo');
    })).rejects.toThrow('undo');
    expect(await grantsOf(rig, OBJECT, ctx), 'rolled back: pending again').toEqual({ c_1: [request] });

    await rig.engine.transaction(async () => {
      await decide('approved');
      expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
    });
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});
  });

  it('serves rows read in a transaction inside that one only, and rows read before it inside it too', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const ctx = admin();
    rig.finds.length = 0;
    await rig.engine.transaction(async () => {
      for (let i = 0; i < 3; i++) {
        expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
        await line(rig, `in_${i}`);
      }
    });
    expect(rig.finds).toEqual(ASKED.override);
    await grantsOf(rig, OBJECT, ctx);
    expect(rig.finds, 'asked again outside').toEqual([...ASKED.override, ...ASKED.override]);

    rig.finds.length = 0;
    await rig.engine.transaction(async () => {
      expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
      expect(await grantsOf(rig, OTHER, ctx)).toEqual({});
    });
    expect(rig.finds, 'the object not asked about before').toEqual(ASKED.override);
    await grantsOf(rig, OTHER, ctx);
    expect(rig.finds, 'read inside, so not served outside').toEqual([...ASKED.override, ...ASKED.override]);
  });

  it('[#46215] one read in a transaction answers for every object, and for none of another transaction', async () => {
    const rig = await boot();
    const one = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const two = await open(rig, OTHER, 'm_1', [{ type: 'user', value: BY_ID }]);
    await open(rig, OBJECT, 'c_other', [{ type: 'user', value: BY_ID }], OTHER_ORG);
    const all = async (ctx: any) => [await grantsOf(rig, OBJECT, ctx), await grantsOf(rig, OTHER, ctx), await grantsOf(rig, 'nothing_pending', ctx)];
    for (const [ctx, asked] of [[member(BY_ID), ASKED.slate], [admin(), ASKED.override]] as const) {
      for (let i = 0; i < 2; i++) {
        rig.finds.length = 0;
        expect(await rig.engine.transaction(() => all(ctx))).toEqual([{ c_1: [one] }, { m_1: [two] }, {}]);
        expect(rig.finds).toEqual(asked);
      }
    }
    // A request decided inside is met there, by the object nobody had asked about too.
    await rig.engine.transaction(async () => {
      expect(await grantsOf(rig, OBJECT, admin())).toEqual({ c_1: [one] });
      await rig.svc.decideNode(two, { decision: 'approve', actorId: BY_ID }, member(BY_ID));
      expect(await grantsOf(rig, OTHER, admin())).toEqual({});
    });
  });

  it('[#46215] more pending requests than the window are asked for per object, and none is lost', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const requests = rig.engine.getDriverForObject('sys_approval_request')!;
    await requests.bulkCreate!('sys_approval_request', Array.from({ length: PENDING_APPROVER_READ_TOGETHER }, (_, i) => ({
      id: `r_${i}`, process_name: 'flow:review', object_name: OTHER, record_id: `m_${i}`, status: 'pending', organization_id: DEFAULT_ORGANIZATION_ID,
    })));
    const ctx = admin();
    rig.finds.length = 0;
    await rig.engine.transaction(async () => {
      expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
      expect(Object.keys(await grantsOf(rig, OTHER, ctx))).toHaveLength(PENDING_APPROVER_READ_TOGETHER);
      await grantsOf(rig, OBJECT, ctx);
    });
    expect(rig.finds, 'once for all, then once per object').toEqual(Array(3).fill('sys_approval_request'));
  });

  it('an epoch bump that is no write retires it, and so does its age', async () => {
    const rig = await boot();
    const request = await open(rig, OBJECT, 'c_1', [{ type: 'user', value: BY_ID }]);
    const ctx = admin();
    // A whole number: a fraction plus the limit can round to just under it.
    let clock = Math.ceil(performance.now());
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    await grantsOf(rig, OBJECT, ctx);
    // Another process decides it: this engine sees no write.
    await rig.engine.getDriverForObject('sys_approval_request')!.update('sys_approval_request', request, { status: 'approved' });
    rig.finds.length = 0;
    clock += PENDING_APPROVER_READ_KEPT_MS - 1;
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({ c_1: [request] });
    expect(rig.finds).toEqual([]);
    clock += 1;
    expect(await grantsOf(rig, OBJECT, ctx)).toEqual({});

    rig.finds.length = 0;
    await grantsOf(rig, OBJECT, ctx);
    expect(rig.finds).toEqual([]);
    rig.engine.writeEpoch.bump('remote');
    await grantsOf(rig, OBJECT, ctx);
    expect(rig.finds).toEqual(ASKED.override);
  });

  it('declares no gate on the objects it watches, so analytics still serves them with native SQL', async () => {
    const rig = await boot();
    expect(rig.engine.hasObjectMiddleware('sys_user')).toBe(false);
  });
});
