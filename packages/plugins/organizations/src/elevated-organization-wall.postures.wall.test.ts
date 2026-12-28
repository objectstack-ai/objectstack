// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app-authored elevation is judged by its caller's organization wall,
 * under the `single` posture — the
 * system flow's case, whose run envelope is built by the automation engine
 * rather than spread from the request (the `isolated` matrix, every elevation
 * kind, is `elevated-organization-wall.wall.test.ts`).
 *
 * - `single`: a person outside every organization reads no tenant-scoped row
 *   at the plain door (ADR-0093 D8.1, as amended), and a system flow run for
 *   that person reads none and writes none either.
 *
 * ## What is real
 *
 * `bootStack` (`@objectstack/verify`): auth (better-auth organizations), the
 * security plugin, the app plugin and the automation engine. Every flow is started through
 * `POST /api/v1/actions/...` (an action of `type: 'flow'`). Rows are seeded and
 * read back through the engine as SYSTEM.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const TASK = 'eop_task';
const NOTE = 'eop_note';

const APP = {
  manifest: { id: 'com.example.eop', namespace: 'eop', version: '0.0.1', type: 'app', name: 'Elevated Org Wall Postures Fixture' },
  requires: ['automation', 'triggers'],
  objects: [
    {
      name: TASK,
      label: 'Task',
      sharingModel: 'public_read_write',
      fields: { name: { type: 'text', label: 'Name' }, touched: { type: 'text', label: 'Touched' } },
    },
    {
      name: NOTE,
      label: 'Note',
      sharingModel: 'public_read_write',
      tenancy: { enabled: false },
      fields: { name: { type: 'text', label: 'Name' }, seen: { type: 'text', label: 'Seen' } },
    },
  ],
  actions: [
    { name: 'eop_flow_read', label: 'Flow read', objectName: TASK, type: 'flow', target: 'eop_sys_read' },
    { name: 'eop_flow_write', label: 'Flow write', objectName: TASK, type: 'flow', target: 'eop_sys_write' },
  ],
  flows: [
    {
      name: 'eop_sys_read',
      label: 'System read',
      type: 'screen',
      status: 'active',
      runAs: 'system',
      variables: [{ name: 'found', type: 'record_collection', isInput: false, isOutput: false }],
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'read', type: 'get_record', label: 'Read', config: { objectName: TASK, limit: 100, outputVariable: 'found' } },
        {
          id: 'report',
          type: 'create_record',
          label: 'Report',
          config: { objectName: NOTE, fields: { name: 'seen-flow', seen: { dialect: 'cel', source: 'string(size(found))' } } },
        },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'read' },
        { id: 'e2', source: 'read', target: 'report' },
        { id: 'e3', source: 'report', target: 'end' },
      ],
    },
    {
      name: 'eop_sys_write',
      label: 'System write',
      type: 'screen',
      status: 'active',
      runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'write', type: 'update_record', label: 'Write', config: { objectName: TASK, filter: { name: 'T1' }, multi: true, fields: { touched: 'flow' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'write' },
        { id: 'e2', source: 'write', target: 'end' },
      ],
    },
  ],
};

const SYS = { context: { isSystem: true } } as const;
const OUTSIDER_PASSWORD = 'Outsider-Pass-123';

/** Boot `APP` under `env`, restoring the environment it found when stopped. */
function walledBoot(env: ReadonlyArray<readonly [string, string]>) {
  const restore: Array<[string, string | undefined]> = [];
  let stack!: VerifyStack;
  return {
    async start(): Promise<VerifyStack> {
      for (const [name, value] of env) {
        restore.push([name, process.env[name]]);
        process.env[name] = value;
      }
      stack = await bootStack(APP as never, { automation: true });
      return stack;
    },
    async stop(): Promise<void> {
      await stack?.stop();
      for (const [name, value] of restore.reverse()) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    },
  };
}

async function answer(res: Response): Promise<{ status: number; body: any }> {
  return { status: res.status, body: await res.json().catch(() => undefined) };
}

describe('single: a system flow run for a person outside every organization', () => {
  const boot = walledBoot([]);
  let stack: VerifyStack;
  let ql: any;
  let outsider: string;

  const noteSeen = async (name: string): Promise<unknown> => {
    const [row] = await ql.find(NOTE, { where: { name }, limit: 1 }, SYS);
    return row ? (row.seen ?? '') : undefined;
  };

  beforeAll(async () => {
    stack = await boot.start();
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signUp('eop-outsider@verify.test', OUTSIDER_PASSWORD);
    const [user] = await ql.find('sys_user', { where: { email: 'eop-outsider@verify.test' }, limit: 1 }, SYS);
    // Outside every organization: no current membership at all. Ending a
    // membership ends the sessions it backed, so the person signs in again.
    for (const m of await ql.find('sys_member', { where: { user_id: user.id } }, SYS)) {
      await ql.delete('sys_member', { where: { id: m.id }, ...SYS });
    }
    outsider = await stack.signIn('eop-outsider@verify.test', OUTSIDER_PASSWORD);
    const [org] = await ql.find('sys_organization', { where: {}, limit: 1 }, SYS);
    await ql.insert(TASK, { name: 'T1' }, { context: { isSystem: true, tenantId: org.id } });
  }, 180_000);

  afterAll(async () => {
    await boot.stop();
  });

  it('PREMISE: the posture is single and the person holds no membership', async () => {
    const tenancy: any = await stack.kernel.getServiceAsync('tenancy');
    expect(tenancy.posture).toBe('single');
    const [user] = await ql.find('sys_user', { where: { email: 'eop-outsider@verify.test' }, limit: 1 }, SYS);
    expect(await ql.find('sys_member', { where: { user_id: user.id } }, SYS)).toEqual([]);
  });

  /** A run that is this person's, started beneath the doors: the engine is handed their request's own context. */
  const runAsOutsider = async (flow: 'eop_sys_read' | 'eop_sys_write'): Promise<any> => {
    const context = { ...((await stack.contextFor(outsider)) as Record<string, unknown>), object: TASK, event: 'manual', params: {} };
    return ((await stack.kernel.getServiceAsync('automation')) as any).execute(flow, context);
  };

  it('no door starts it for them by name', async () => {
    for (const action of ['eop_flow_read', 'eop_flow_write']) {
      const r = await answer(await stack.apiAs(outsider, 'POST', `/actions/${TASK}/${action}`, { params: {} }));
      expect([r.status, r.body?.error?.code], action).toEqual([403, 'PERMISSION_DENIED']);
    }
    expect(await noteSeen('seen-flow')).toBeUndefined();
  });

  it('a run that is theirs reads nothing of a tenant-scoped object', async () => {
    const r = await runAsOutsider('eop_sys_read');
    expect(r.success, JSON.stringify(r)).toBe(true);
    expect(await noteSeen('seen-flow')).toBe('0');
  });

  it('its write is refused naming the missing membership, and nothing is written', async () => {
    const r = await runAsOutsider('eop_sys_write');
    expect(r.success, JSON.stringify(r)).toBe(false);
    expect(JSON.stringify(r)).toContain('PERMISSION_DENIED');
    expect(JSON.stringify(r)).toContain('no current membership');
    const [t1] = await ql.find(TASK, { where: { name: 'T1' }, limit: 1 }, SYS);
    expect(t1.touched ?? null).toBeNull();
  });
});
