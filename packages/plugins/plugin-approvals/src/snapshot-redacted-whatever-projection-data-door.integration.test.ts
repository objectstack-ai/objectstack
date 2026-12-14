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

/** An object of text columns, keyed `id`. */
const textObject = (name: string, columns: string[]) => ({
  name,
  label: name,
  fields: Object.fromEntries([
    ['id', { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true }],
    ...columns.map((c) => [c, { name: c, label: c, type: 'text' as const }]),
  ]),
});
/** The stores a reader's envelope is resolved from, empty: every user holds no grant. */
const authzStores = [
  textObject('sys_member', ['user_id', 'organization_id', 'role', 'valid_from', 'valid_until']),
  textObject('sys_user_position', ['user_id', 'position', 'organization_id']),
  textObject('sys_user_permission_set', [
    'user_id', 'permission_set', 'permission_set_package', 'organization_id', 'valid_from', 'valid_until',
  ]),
];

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

/**
 * The rule where no field answer can be had for the reader, through both doors
 * of the real plugin: where a field-visibility source is installed and has no
 * answer for the reader, neither the data door nor the approvals door serves
 * the snapshot to a non-system reader, and the approvals door serves the sign
 * that the values are unavailable; where none is installed, both doors serve
 * it whole, as a direct read of the record is.
 */
describe('both doors withhold the snapshot where an installed field-visibility source has no answer for the reader', () => {
  type Mode = 'answer' | 'no-answer' | 'throws' | 'throws-for-system-too';

  interface Rig {
    engine: ObjectQL;
    protocol: ObjectStackProtocolImplementation;
    approvals: any;
    requestId: string;
  }

  /** One request opened by the real approval node, on a rig whose `security` service is `security` (none when absent). */
  async function rig(security: unknown | undefined, tag: string): Promise<Rig> {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, account, ...authzStores, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, tag, tag);
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const id of [SUBMITTER, RESTRICTED, FULL]) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYSTEM } as any);
    }
    const automation = new AutomationEngine(silent);
    const services: Record<string, unknown> = { objectql: engine, automation };
    if (security) services.security = security;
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
    const record = { id: 'acc_1', name: 'Acme', [WITHHELD]: 9000 };
    await engine.insert(OBJECT, record, { context: SYSTEM } as any);
    const run = await automation.execute(FLOW.name, { object: OBJECT, record, userId: SUBMITTER } as any);
    expect(run.status, 'the run paused on its approval step').toBe('paused');
    const rows: any[] = await engine.find(REQUEST, {
      where: { record_id: record.id, status: 'pending' }, context: SYSTEM,
    } satisfies EngineQueryOptions);
    expect(rows).toHaveLength(1);
    return {
      engine,
      protocol: new ObjectStackProtocolImplementation(engine as any),
      approvals: services.approvals,
      requestId: rows[0].id,
    };
  }

  const dataRow = async (r: Rig, context: any): Promise<any> => {
    const res: any = await r.protocol.findData({ object: REQUEST, query: { id: r.requestId }, context });
    expect(res.records).toHaveLength(1);
    return res.records[0];
  };
  const snapshotOf = (row: any) => JSON.parse(String(row.payload_json));
  const dataRowById = async (r: Rig, context: any): Promise<any> =>
    ((await r.protocol.getData({ object: REQUEST, id: r.requestId, context } as any)) as any).record;

  describe('a field-visibility source is installed', () => {
    let mode: Mode = 'answer';
    let r: Rig;
    const switched = {
      async getReadableFields(object: string, context?: any) {
        if (object !== OBJECT) return undefined;
        if (mode === 'throws-for-system-too') throw new Error('field visibility unavailable');
        if (context?.isSystem || mode === 'answer') return ACCOUNT_FIELDS;
        if (mode === 'throws') throw new Error('field visibility unavailable');
        return undefined;
      },
      async getQueryableFields(object: string, context?: any) {
        return switched.getReadableFields(object, context);
      },
    };

    beforeAll(async () => {
      r = await rig(switched, 'approvals-snapshot-no-answer-installed');
    });
    afterAll(async () => {
      try { await r?.engine.destroy(); } catch { /* noop */ }
    });

    for (const how of ['no-answer', 'throws'] as const) {
      it(`${how}: the data door serves neither value-bearing column, list or by id`, async () => {
        mode = how;
        try {
          for (const row of [await dataRow(r, reader(FULL)), await dataRowById(r, reader(FULL))]) {
            expect(row).not.toHaveProperty('payload_json');
            expect(row).not.toHaveProperty('prior_values_json');
            expect(row.id).toBe(r.requestId);
          }
        } finally { mode = 'answer'; }
      });

      it(`${how}: the approvals door serves no snapshot, nothing derived from it, and the sign`, async () => {
        mode = how;
        try {
          const one: any = await r.approvals.getRequest(r.requestId, reader(FULL));
          const [listed]: any[] = await r.approvals.listRequests({ recordId: 'acc_1' }, reader(FULL));
          for (const [door, row] of [['getRequest', one], ['listRequests', listed]] as const) {
            for (const member of ['payload', 'payload_display', 'payload_labels', 'record_title', 'prior_values', 'opening_reading']) {
              expect(row, `${door} ${member}`).not.toHaveProperty(member);
            }
            expect(row.payload_withheld, door).toBe(true);
            expect(row.id, door).toBe(r.requestId);
          }
        } finally { mode = 'answer'; }
      });

      it(`${how}: a system read is served the snapshot whole at both doors`, async () => {
        mode = how;
        try {
          expect(snapshotOf(await dataRow(r, SYSTEM))).toHaveProperty(WITHHELD);
          const row: any = await r.approvals.getRequest(r.requestId, SYSTEM);
          expect(row.payload).toHaveProperty(WITHHELD);
          expect(row).not.toHaveProperty('payload_withheld');
        } finally { mode = 'answer'; }
      });
    }

    it('the source fails for the system reader too: a system read is served the snapshot and the title whole', async () => {
      mode = 'throws-for-system-too';
      try {
        const one: any = await r.approvals.getRequest(r.requestId, SYSTEM);
        const [listed]: any[] = await r.approvals.listRequests({ recordId: 'acc_1' }, SYSTEM);
        for (const [door, row] of [['getRequest', one], ['listRequests', listed]] as const) {
          expect(row.payload, door).toHaveProperty(WITHHELD);
          expect(row.record_title, door).toBe('Acme');
          expect(row, door).not.toHaveProperty('payload_withheld');
        }
      } finally { mode = 'answer'; }
    });

    it('control: with an answer, both doors serve the snapshot, with no sign', async () => {
      expect(snapshotOf(await dataRow(r, reader(FULL)))).toHaveProperty(WITHHELD);
      const row: any = await r.approvals.getRequest(r.requestId, reader(FULL));
      expect(row.payload).toHaveProperty(WITHHELD);
      expect(row).not.toHaveProperty('payload_withheld');
    });
  });

  describe('no field-visibility source is installed', () => {
    let r: Rig;
    beforeAll(async () => {
      r = await rig(undefined, 'approvals-snapshot-no-source');
    });
    afterAll(async () => {
      try { await r?.engine.destroy(); } catch { /* noop */ }
    });

    it('the data door serves the snapshot whole, as a direct read of the record is', async () => {
      const row = await dataRow(r, reader(RESTRICTED));
      expect(snapshotOf(row)).toHaveProperty(WITHHELD);
      const record: any = await r.protocol.getData({ object: OBJECT, id: 'acc_1', context: reader(RESTRICTED) } as any);
      expect(record.record).toHaveProperty(WITHHELD);
    });

    it('the approvals door serves the snapshot whole, with no sign', async () => {
      const row: any = await r.approvals.getRequest(r.requestId, reader(RESTRICTED));
      expect(row.payload).toHaveProperty(WITHHELD);
      expect(row).not.toHaveProperty('payload_withheld');
    });

    it('a notification titles the record for a recipient whose envelope resolves, and names it by its id for one whose does not, as before', async () => {
      const unknown = 'no-account@example.com';
      const names: Map<string, string> = await r.approvals.display.subjectNamesFor(
        { object: OBJECT, recordId: 'acc_1' }, [FULL, unknown], undefined,
      );
      expect(names.get(FULL)).toBe('Acme');
      expect(names.has(unknown)).toBe(false);
    });

    it('a free-text search spanning every object does not match inside the snapshot, as before', async () => {
      // The term is carried only by the snapshot's values.
      expect(await r.approvals.listRequests({ q: '9000' }, reader(RESTRICTED))).toEqual([]);
      expect(await r.approvals.countRequests({ q: '9000' }, reader(RESTRICTED))).toBe(0);
    });

    it('control: a free-text search scoped to the subject object matches inside the snapshot, as before', async () => {
      const rows: any[] = await r.approvals.listRequests({ object: OBJECT, q: '9000' }, reader(RESTRICTED));
      expect(rows.map((row) => row.id)).toEqual([r.requestId]);
    });
  });
});
