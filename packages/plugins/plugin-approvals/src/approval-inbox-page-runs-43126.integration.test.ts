// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43126] An inbox page reads the runs behind its requests once, and serves
 * `viewer.can_send_back` as reading them row by row did.
 *
 * ## The rig
 *
 * A real `ObjectQL` over better-sqlite3 that holds the requests and
 * `sys_automation_run`, and the real `AutomationEngine` over the real durable
 * store. The requests are opened by one engine and listed by a second one over
 * the same rows, as after a restart: the second holds none of the runs and none
 * of the flow versions they started on, so both are really read.
 *
 * ## The comparison
 *
 * The old reading is the service attached to the same engine without
 * `suspendedRunFlows`: each row then asks the engine for its own run, which is
 * the path the list took before and the one the doors still take. Every row of
 * a mixed page is served by both, and the two pages are equal.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { hashSpec } from '@objectstack/metadata-core';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { AutomationEngine, ObjectStoreSuspendedRunStore, SysAutomationRun, installBuiltinNodes } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';

// A case opens dozens of real approval runs on a real engine: up to 4.5 s on the loaded Node 22 lane,
// against a default limit of 5 s.
vi.setConfig({ testTimeout: 60_000 });

const SYS = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const silent = { info() {}, warn() {}, error() {}, debug() {} } as any;
const P1 = 'com.acme.alpha';
const P2 = 'com.acme.beta';

const TASK = { name: 'task', label: 'Task', fields: { name: { name: 'name', type: 'text' as const } } };
const USER = { name: 'sys_user', label: 'User', fields: { email: { name: 'email', type: 'text' as const } } };

/** A one-step approval of version `version`, with or without a revise window; `u1` approves unless told otherwise. */
const flow = (name: string, version: number, revise: boolean, approver = 'u1') => ({
  name, label: `${name} v${version}`, type: 'autolaunched', version,
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: approver }] } },
    ...(revise ? [{ id: 'window', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting revision' }] : []),
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'end', label: 'approve' },
    { id: 'e3', source: 'review', target: 'end', label: 'reject' },
    ...(revise
      ? [{ id: 'e4', source: 'review', target: 'window', label: 'revise' }, { id: 'e5', source: 'window', target: 'review', label: 'resubmit', type: 'back' }]
      : []),
  ],
}) as any;
const checksum = (body: any) => hashSpec(body, 'flow');

let engine: ObjectQL;
let first: AutomationEngine;
let second: AutomationEngine;
let history: ReturnType<typeof vi.fn>;
/** Versions the history cannot read. */
const unreadable = new Set<string>();
const stored = new Map<string, any>();
let opened = 0;

function lifetime(): AutomationEngine {
  const automation = new AutomationEngine(silent, new ObjectStoreSuspendedRunStore(engine as any, silent));
  installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
  registerApprovalNode(automation as any, serviceOn(automation).service, silent);
  return automation;
}

/** A service on `automation`; `read: 'row by row'` hides the page read from it. */
function serviceOn(automation: AutomationEngine, read: 'page' | 'row by row' = 'page') {
  const warn = vi.fn();
  const service = new ApprovalService({ engine: engine as any, logger: { ...silent, warn } });
  service.attachAutomation((read === 'page' ? automation : new Proxy(automation, {
    get(target, key) {
      if (key === 'suspendedRunFlows') return undefined;
      const member = (target as any)[key];
      return typeof member === 'function' ? member.bind(target) : member;
    },
  })) as any);
  return { service, warn };
}

/** Open one request of `name` and answer it as stored. */
async function open(name: string, packageId?: string): Promise<any> {
  const id = `t${String(++opened).padStart(4, '0')}`;
  await engine.insert('task', { id, name: id }, { context: SYS });
  const ctx = { object: 'task', record: { id }, userId: 'submitter' } as any;
  const run = packageId ? await first.executeSlot(packageId, name, ctx) : await first.execute(name, ctx);
  expect(run.status, JSON.stringify(run)).toBe('paused');
  return (await engine.find('sys_approval_request', { where: { record_id: id }, context: SYS }))[0];
}
const patch = (id: string, data: any) => engine.update('sys_approval_request', { id, ...data }, { context: SYS });

/** Finds on `sys_automation_run` while `call` runs. */
async function runFinds<T>(call: () => Promise<T>): Promise<{ value: T; finds: number }> {
  const find = vi.spyOn(engine, 'find');
  try {
    const value = await call();
    return { value, finds: find.mock.calls.filter(([object]) => object === 'sys_automation_run').length };
  } finally {
    find.mockRestore();
  }
}
const inbox = (service: ApprovalService) => service.listRequests({ status: 'pending' }, asUser('u1'));
const sendBack = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.id, r.viewer?.can_send_back]));

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  for (const def of [USER, TASK, SysAutomationRun, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
    engine.registry.registerObject(def as any, 'approvals-page-test', 'approvals-page-test');
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  for (const id of ['u1', 'u2', 'submitter']) await engine.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
});

afterAll(async () => { await engine?.destroy(); });

beforeEach(async () => {
  for (const table of ['sys_approval_action', 'sys_approval_approver', 'sys_approval_request', 'sys_automation_run']) {
    await engine.delete(table, { where: { id: { $ne: '' } }, multi: true, context: SYS });
  }
  unreadable.clear();
  stored.clear();
  first = lifetime();
  second = lifetime();
  history = vi.fn(async (_name: string, sum: string) => {
    if (unreadable.has(sum)) throw new Error('history down');
    return stored.get(sum) ?? null;
  });
  second.setFlowHistorySource(history as any);
});

/** Register on the first lifetime, and keep the version in the history. */
function publish(body: any, packageId?: string) {
  first.registerFlow(body.name, body, ...(packageId ? [{ source: 'package' as const, packageId, holder: packageId }] : []));
  stored.set(checksum(body), body);
}

describe('[#43126] an inbox page reads the runs behind its requests once', () => {
  it('24 requests on three flow versions: one find for the runs, each version read once, every row answered', async () => {
    const versions = [flow('expense', 1, true), flow('expense', 2, false), flow('expense', 3, true)];
    const expected: Record<string, boolean> = {};
    for (const [i, body] of versions.entries()) {
      publish(body);
      for (let n = 0; n < 8; n += 1) expected[(await open('expense')).id] = i !== 1;
    }
    second.registerFlow('expense', flow('expense', 4, false));

    const { service, warn } = serviceOn(second);
    const page = await runFinds(() => inbox(service));
    expect(sendBack(page.value)).toEqual(expected);
    expect(page.finds).toBe(1);
    expect(history.mock.calls.map(([, sum]) => sum).sort()).toEqual(versions.map(checksum).sort());
    expect(warn).not.toHaveBeenCalled();
  });

  it('a mixed page is served the same, row for row, as by reading each run on its own', async () => {
    // One name in the deployment, republished with and without its window.
    const v1 = flow('expense', 1, true);
    const v2 = flow('expense', 2, false);
    const v3 = flow('expense', 3, true);
    const lost = flow('expense', 9, true);
    // One name held by two packages; one held by a package that withdraws beside another; one gone altogether.
    const both = [[flow('shared', 1, true), P1], [flow('shared', 2, false), P2]] as const;
    const left = [[flow('leaving', 1, true), P1], [flow('leaving', 2, true), P2]] as const;
    const gone = flow('gone', 1, true);
    const shut = flow('renamed', 1, true);

    const kinds: Record<string, string[]> = {};
    const add = (kind: string, req: any) => { (kinds[kind] ??= []).push(req.id); return req.id as string; };
    for (const body of [v1, v2, v3]) {
      publish(body);
      for (let n = 0; n < 3; n += 1) {
        add(`v${body.version}`, await open('expense'));
        await patch(add(`v${body.version} unstamped`, await open('expense')), { process_package: null });
        await patch(add(`v${body.version} no run waits`, await open('expense')), { flow_run_id: `run_nobody_${body.version}_${n}` });
        await patch(add(`v${body.version} no run`, await open('expense')), { flow_run_id: null });
      }
    }
    publish(lost);
    stored.delete(checksum(lost));
    for (let n = 0; n < 2; n += 1) add('version lost', await open('expense'));
    const ended = await open('expense');
    add('run ended', ended);
    await engine.delete('sys_automation_run', { where: { id: ended.flow_run_id }, context: SYS });
    for (const [body, holder] of [...both, ...left]) publish(body, holder);
    for (const name of ['shared', 'leaving']) {
      for (const holder of [P1, P2]) {
        add(`${name} ${holder}`, await open(name, holder));
        await patch(add(`${name} ${holder} unstamped`, await open(name, holder)), { process_package: null });
        await patch(add(`${name} ${holder} unstamped, no run waits`, await open(name, holder)), { process_package: null, flow_run_id: `run_nobody_${name}_${holder}` });
      }
    }
    publish(gone);
    add('flow gone', await open('gone'));
    publish(shut);
    add('its step renamed', await open('renamed'));
    const other = flow('others', 1, true, 'u2');
    publish(other);
    await patch(add('not the viewer\'s', await open('others')), { submitter_id: 'u1' });
    await patch(add('not a flow', await open('expense')), { process_name: 'manual' });

    second.registerFlow('expense', flow('expense', 4, true));
    for (const [body, holder] of [...both, ...left]) second.registerFlow(body.name, body, { source: 'package', packageId: holder, holder });
    second.withdrawFlowSlot(P1, 'leaving');
    const renamed = flow('renamed', 2, true);
    second.registerFlow('renamed', JSON.parse(JSON.stringify(renamed).replaceAll('"review"', '"sign"')));
    second.registerFlow('others', other);

    const answers = new Set<unknown>();
    for (const outage of ['none', 'v1', 'v2 and v3', 'the run store']) {
      unreadable.clear();
      if (outage === 'v1') unreadable.add(checksum(v1));
      if (outage === 'v2 and v3') for (const body of [v2, v3]) unreadable.add(checksum(body));
      const find = engine.find.bind(engine);
      const down = vi.spyOn(engine, 'find').mockImplementation(async (object: any, ...rest: any[]) => {
        if (outage === 'the run store' && object === 'sys_automation_run') throw new Error('store down');
        return await (find as any)(object, ...rest);
      });
      try {
        const rowByRow = await inbox(serviceOn(second, 'row by row').service);
        const paged = await inbox(serviceOn(second).service);
        expect(rowByRow.map((r) => r.id).sort()).toEqual(Object.values(kinds).flat().sort());
        const byKind = (rows: any[]) => {
          const served = sendBack(rows);
          return Object.fromEntries(Object.entries(kinds).map(([kind, ids]) => [kind, ids.map((id) => served[id])]));
        };
        expect(byKind(paged), `outage: ${outage}`).toEqual(byKind(rowByRow));
        expect(paged, `outage: ${outage}`).toEqual(rowByRow);
        for (const row of paged) answers.add(row.viewer?.can_send_back);
        if (outage === 'none') {
          expect(byKind(paged)).toMatchObject({
            v1: [true, true, true], v2: [false, false, false], v3: [true, true, true],
            [`shared ${P1} unstamped`]: [true], [`shared ${P2} unstamped`]: [false],
            [`leaving ${P1}`]: [false], 'flow gone': [false], 'not the viewer\'s': [false], 'not a flow': [false],
          });
        }
        if (outage === 'v1') expect(byKind(paged)).toMatchObject({ v1: [false, false, false], v3: [true, true, true] });
      } finally {
        down.mockRestore();
      }
    }
    expect([...answers].sort()).toEqual([false, true]);
  });

  it('what cannot be read is told in one line for the page: the whole store, or one version', async () => {
    const [v1, v2] = [flow('expense', 1, true), flow('expense', 2, true)];
    for (const body of [v1, v2]) {
      publish(body);
      for (let n = 0; n < 5; n += 1) await open('expense');
    }
    second.registerFlow('expense', flow('expense', 3, true));

    unreadable.add(checksum(v1));
    const one = serviceOn(second);
    expect(Object.values(sendBack(await inbox(one.service))).filter(Boolean)).toHaveLength(5);
    expect(one.warn.mock.calls).toEqual([[
      expect.stringContaining('send-back is not offered'), { runs: 5, run: expect.any(String), error: expect.stringContaining('history down') },
    ]]);

    const all = serviceOn(second);
    const down = vi.spyOn(second, 'suspendedRunFlows').mockRejectedValue(new Error('store down'));
    expect(Object.values(sendBack(await inbox(all.service))).filter(Boolean)).toEqual([]);
    down.mockRestore();
    expect(all.warn.mock.calls).toEqual([[
      expect.stringContaining('send-back is not offered'), { runs: 10, run: expect.any(String), error: 'store down' },
    ]]);
  });

  it('the single read and the send-back door still ask for their one run', async () => {
    publish(flow('expense', 1, true));
    const req = await open('expense');
    second.registerFlow('expense', flow('expense', 2, false));
    const many = vi.spyOn(second, 'suspendedRunFlows');
    const alone = vi.spyOn(second, 'suspendedRunFlow');
    const { service } = serviceOn(second);
    expect((await service.getRequest(req.id, asUser('u1')))?.viewer?.can_send_back).toBe(true);
    expect(alone).toHaveBeenCalledWith(req.flow_run_id);
    expect((await service.sendBack(req.id, { actorId: 'u1', comment: 'fix' }, asUser('u1'))).request.status).toBe('returned');
    expect(many).not.toHaveBeenCalled();
  });
});
