// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule, through the generic data door: an approval request's
 * value-bearing snapshot column is served under the reader's field-level
 * redaction on every read, whatever the read projects.
 *
 * ## The rig
 *
 * The rig of `action-locale-data-door.integration.test.ts`: a real `ObjectQL`
 * over `SqlDriver` (better-sqlite3, in-memory), the real `AutomationEngine`
 * running a flow through the real approval node, and the real
 * `ApprovalsServicePlugin`, with a `security` service standing in for the
 * field-visibility answer. The data door is
 * `ObjectStackProtocolImplementation`'s `findData` / `getData`, the calls
 * `GET /api/v1/data/sys_approval_request` and `GET …/:id` make.
 *
 * Disclosure discipline: no test title states a value.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine } from '@objectstack/service-automation';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const reader = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

const REQUEST = 'sys_approval_request';
const SUBMITTER = 'u_sub';
/** An approver withheld a field of the subject object. */
const RESTRICTED = 'u_restricted';
/** An approver served every field of the subject object. */
const FULL = 'u_full';
const OBJECT = 'crm_account';
/** The subject field withheld from the restricted approver. */
const WITHHELD = 'credit_limit';

const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    email: { name: 'email', label: 'Email', type: 'text' as const },
  },
};
const account = {
  name: OBJECT,
  label: 'Account',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    [WITHHELD]: { name: WITHHELD, label: 'Credit Limit', type: 'number' as const },
  },
};
const ACCOUNT_FIELDS = Object.keys(account.fields);

/** One approval step whose slate names both approvers. */
const FLOW = {
  name: 'account_approval', label: 'Account Approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'review', type: 'approval', label: 'Review',
      config: { approvers: [{ type: 'user', value: RESTRICTED }, { type: 'user', value: FULL }] },
    },
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'ok', label: 'approve' },
    { id: 'e3', source: 'review', target: 'no', label: 'reject' },
  ],
};

/** The field-visibility answer: the restricted approver is withheld one subject field. */
const security = {
  async getReadableFields(object: string, context?: any) {
    if (object !== OBJECT) return undefined;
    if (context?.userId === RESTRICTED) return ACCOUNT_FIELDS.filter((f) => f !== WITHHELD);
    return ACCOUNT_FIELDS;
  },
  async getQueryableFields(object: string, context?: any) {
    return security.getReadableFields(object, context);
  },
};

async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: silent,
  };
  await new ApprovalsServicePlugin().init(ctx);
  return manifest.objects;
}

describe('the data door serves the snapshot column under the reader\'s field-level redaction whatever the read projects', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let protocol: ObjectStackProtocolImplementation;
  let requestId: string;

  /** `GET /data/sys_approval_request?id=…&select=…`: the one row the door hands back. */
  const listed = async (context: any, select: string): Promise<any> => {
    const res: any = await protocol.findData({ object: REQUEST, query: { id: requestId, $select: select }, context });
    expect(res.records).toHaveLength(1);
    return res.records[0];
  };
  /** `GET /data/sys_approval_request/:id?select=…`. */
  const byId = async (context: any, select: string): Promise<any> => {
    const res: any = await protocol.getData({ object: REQUEST, id: requestId, select, context } as any);
    return res.record;
  };
  const snapshotOf = (row: any) => JSON.parse(String(row.payload_json));

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, account, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-snapshot-projection-test', 'approvals-snapshot-projection-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const id of [SUBMITTER, RESTRICTED, FULL]) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYSTEM } as any);
    }

    automation = new AutomationEngine(silent);
    const services: Record<string, unknown> = { objectql: engine, automation, security };
    const ctx: any = {
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
        return services[name];
      },
      registerService: (name: string, service: unknown) => { services[name] = service; },
      hook: () => {},
      logger: silent,
    };
    await new ApprovalsServicePlugin().start(ctx);
    automation.registerFlow(FLOW.name, FLOW as any);
    protocol = new ObjectStackProtocolImplementation(engine as any);

    const record = { id: 'acc_1', name: 'Acme', [WITHHELD]: 9000 };
    await engine.insert(OBJECT, record, { context: SYSTEM } as any);
    const run = await automation.execute(FLOW.name, { object: OBJECT, record, userId: SUBMITTER } as any);
    expect(run.status, 'the run paused on its approval step').toBe('paused');
    const rows: any[] = await engine.find(REQUEST, {
      where: { record_id: record.id, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    expect(rows).toHaveLength(1);
    requestId = rows[0].id;
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the rig stored what the pins read: the snapshot holds the withheld field', async () => {
    const [row]: any[] = await engine.find(REQUEST, {
      where: { id: requestId }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    expect(snapshotOf(row)).toHaveProperty(WITHHELD);
    expect(row.object_name).toBe(OBJECT);
  });

  it('the list read, projected to the snapshot column: served narrowed, only the columns it selected', async () => {
    const row = await listed(reader(RESTRICTED), 'id,payload_json');
    expect(snapshotOf(row)).not.toHaveProperty(WITHHELD);
    expect(snapshotOf(row)).toHaveProperty('name');
    expect(row).not.toHaveProperty('object_name');
  });

  it('the by-id read, projected to the snapshot column: served narrowed, only the columns it selected', async () => {
    const row = await byId(reader(RESTRICTED), 'id,payload_json');
    expect(snapshotOf(row)).not.toHaveProperty(WITHHELD);
    expect(row).not.toHaveProperty('object_name');
  });

  it('control: the unprojected read is served narrowed as well', async () => {
    const res: any = await protocol.findData({ object: REQUEST, query: { id: requestId }, context: reader(RESTRICTED) });
    expect(snapshotOf(res.records[0])).not.toHaveProperty(WITHHELD);
  });

  it('control: a reader served every field is served the snapshot whole under the same projection', async () => {
    const listedRow = await listed(reader(FULL), 'id,payload_json');
    expect(snapshotOf(listedRow)).toHaveProperty(WITHHELD);
    expect(listedRow).not.toHaveProperty('object_name');
    expect(snapshotOf(await byId(reader(FULL), 'id,payload_json'))).toHaveProperty(WITHHELD);
  });

  it('control: a system read is served the snapshot whole under the same projection', async () => {
    const row = await listed(SYSTEM, 'id,payload_json');
    expect(snapshotOf(row)).toHaveProperty(WITHHELD);
  });
});
