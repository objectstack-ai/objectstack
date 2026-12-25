// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25251, ruling 6354966423, letter B] A system context a flow run opened
 * writes no identity assignment.
 *
 * The context a `runAs: 'system'` run hands its data nodes carries `isSystem`
 * and the run's `flowRunId` (`resolveRunDataContext`, service-automation). The
 * data middleware refuses that context's governed writes to the four
 * identity-assignment objects ahead of its `isSystem` bypass, so the D12 gate
 * and the organization doors are not skipped by elevation.
 *
 * ## The contract, per context
 *
 *  - `isSystem` + `flowRunId`, user-triggered or user-less: every governed verb
 *    on each of the four objects is refused with `PERMISSION_DENIED` (403) and
 *    a prescription, and the store does not move.
 *  - `isSystem` without `flowRunId` (a seeder, better-auth, a system service):
 *    the same writes land, as before.
 *  - `flowRunId` without `isSystem` (a `runAs: 'user'` run): not judged by the
 *    refusal. It reaches the D12 gate as the user it acts for: a tenant-level
 *    administrator's grant is admitted and stamped with that user as
 *    `granted_by`; a plain member's is refused by the gate, not by the refusal.
 *  - Reads of the four objects, and writes to every other object, under the
 *    flow's system context are unchanged.
 *  - [#25653] `isSystem` + the app-automation elevation mark (a hook's
 *    `runAs: 'system'`, an action body): refused like the flow, each with its
 *    own subject and prescription; a context carrying a run and a mark is
 *    answered as the flow. The mark without `isSystem` is not judged. The
 *    paths that set the mark are driven end to end in runtime
 *    (`app-automation-identity-write-refusal.integration.test.ts`).
 *
 * The first block judges the predicate directly, over every verb the D12 gate
 * governs (`transfer`, `restore` and `purge` have no engine verb to drive). The
 * rest drive the real `SecurityPlugin` middleware over a real `ObjectQL`
 * engine and a real SQL driver, and read the stored rows back.
 */

import { describe, it, expect, vi, afterEach, afterAll, beforeAll, beforeEach } from 'vitest';
import { ObjectKernel, appAuthoredSystemContext, markAppAutomationElevation, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { GOVERNED_OPERATIONS } from './delegated-admin-gate.js';
import {
  APPEND_ONLY_REFUSED_OPERATIONS,
  FLOW_SYSTEM_IDENTITY_WRITE_OBJECTS,
  assertAppAutomationAppendOnlyWriteAllowed,
  assertFlowSystemIdentityWriteAllowed,
  resetAppAutomationAppendOnlyInsertWarnings,
  warnAppAutomationAppendOnlyInsert,
} from './flow-system-identity-write-refusal.js';
import { SysUserPermissionSet, SysUserPosition } from './objects/index.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { SysPermissionSet, SysPosition, SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { GRANT_TERMS } from './__tests__/grant-terms.testkit.js';

const pk = { name: 'id', type: 'text' as const, primaryKey: true };
const text = (name: string) => ({ name, type: 'text' as const });
/** A minimal stand-in for an object this package does not ship. */
const inline = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: { id: pk, ...Object.fromEntries(fields.map((f) => [f, text(f)])) },
});

/** The baseline every caller holds: nothing. */
const MEMBER = PermissionSetSchema.parse({ name: 'qa_member', objects: {} });

/** ADR-0066 tenant-level admin: the superuser wildcard. */
const TENANT_ADMIN = PermissionSetSchema.parse({
  name: 'qa_tenant_admin',
  objects: {
    '*': {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    },
  },
});

const ADMIN = 'usr_admin';
const PLAIN = 'usr_plain';
const TARGET = 'usr_target';

/**
 * A `runAs: 'system'` run's data context, as `resolveRunDataContext` builds it for a run a member triggered
 * in their active organization: the trigger's organization and the member's membership set ride along, so
 * the organization wall (`app-automation-organization-wall.ts`) scopes the run as it scopes that member.
 */
const FLOW_SYSTEM = {
  isSystem: true,
  actor: 'svc:flow:qa_flow',
  userId: ADMIN,
  tenantId: 'org_default',
  accessible_org_ids: ['org_default'],
  flowRunId: 'run_1',
};
/** The same for a user-less (scheduled) run. */
const FLOW_SYSTEM_USERLESS = { isSystem: true, actor: 'svc:flow:qa_flow', positions: [], permissions: [], flowRunId: 'run_2' };
/** A platform writer's own system context: no run. */
const SEEDER = { isSystem: true };
/** A `runAs: 'user'` run's data context for a tenant-level administrator (run setup seeds the membership set). */
const FLOW_USER_ADMIN = { isSystem: false, userId: ADMIN, positions: [], permissions: ['qa_tenant_admin'], accessible_org_ids: ['org_default'], flowRunId: 'run_3' };
/** A `runAs: 'user'` run's data context for a plain member. */
const FLOW_USER_PLAIN = { isSystem: false, userId: PLAIN, positions: [], permissions: ['qa_member'], accessible_org_ids: ['org_default'], flowRunId: 'run_4' };

const opts = (context: Record<string, unknown>) => ({ context: { ...context } }) as never;

/** A row of each of the four objects, insertable by the seeder. */
const ROWS: Record<string, (id: string) => Record<string, unknown>> = {
  sys_user_position: (id) => ({ id, user_id: TARGET, position: 'qa_rep', business_unit_id: 'bu_east' }),
  sys_user_permission_set: (id) => ({ id, user_id: TARGET, permission_set: 'qa_plain', ...GRANT_TERMS }),
  sys_invitation: (id) => ({ id, email: `${id}@example.test`, role: 'member', status: 'pending', inviter_id: ADMIN }),
  sys_member: (id) => ({ id, user_id: TARGET, organization_id: 'org_default', role: 'member' }),
};

/** The column an update changes on each object. */
const EDITS: Record<string, Record<string, unknown>> = {
  sys_user_position: { business_unit_id: 'bu_hq' },
  sys_user_permission_set: { permission_set: 'qa_other' },
  sys_invitation: { role: 'admin' },
  sys_member: { role: 'admin' },
};

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(): Promise<ObjectQL> {
  const engine = new ObjectQL({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } } as never);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.flow-system-identity-write-refusal',
    name: 'flow system identity write refusal',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      { ...inline('sys_user', ['name', 'primary_business_unit_id']), managedBy: 'better-auth' },
      { ...inline('sys_organization', ['name']), managedBy: 'better-auth' },
      inline('sys_business_unit', ['name', 'parent_business_unit_id', 'organization_id']),
      inline('sys_business_unit_member', ['user_id', 'business_unit_id', 'organization_id']),
      { ...inline('sys_member', ['user_id', 'organization_id', 'role']), managedBy: 'better-auth' },
      {
        ...inline('sys_invitation', ['email', 'role', 'status', 'inviter_id', 'organization_id', 'expires_at']),
        managedBy: 'better-auth',
      },
      inline('qa_note', ['title', 'organization_id', 'owner_id']),
      // Two append-only stand-ins, named for the audit ledger and the activity feed.
      { ...inline('sys_audit_log', ['action', 'object_name']), managedBy: 'append-only', systemFields: { tenant: false } },
      {
        ...inline('sys_activity', ['type', 'summary']),
        managedBy: 'append-only',
        systemFields: { tenant: false },
        // The reference a delete of the user it names has to clear.
        fields: { ...inline('sys_activity', ['type', 'summary']).fields, actor_id: { name: 'actor_id', type: 'lookup', reference: 'sys_user' } },
      },
      SysPermissionSet,
      SysPosition,
      SysPositionPermissionSet,
      SysUserPermissionSet,
      SysUserPosition,
    ],
  } as never);
  await engine.syncSchemas();
  engines.push(engine);

  // Fixture rows go in past the middleware: setup is not the subject.
  const SYS = opts(SEEDER);
  await engine.insert('sys_organization', { id: 'org_default', name: 'Default Organization' }, SYS);
  await engine.insert('sys_user', [ADMIN, PLAIN, TARGET].map((id) => ({ id, name: id })), SYS);
  await engine.insert('sys_business_unit', [
    { id: 'bu_hq', name: 'hq', parent_business_unit_id: null },
    { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq' },
  ], SYS);
  await engine.insert('sys_business_unit_member', [{ id: 'bum_target', user_id: TARGET, business_unit_id: 'bu_east' }], SYS);
  await engine.insert('sys_permission_set', [
    { id: 'ps_plain', name: 'qa_plain', label: 'Plain', active: true },
    { id: 'ps_other', name: 'qa_other', label: 'Other', active: true },
  ], SYS);
  await engine.insert('sys_position', [{ id: 'pos_rep', name: 'qa_rep', label: 'Rep', active: true }], SYS);
  await engine.insert('sys_position_permission_set', [{ id: 'pps_rep', position_id: 'pos_rep', permission_set_id: 'ps_plain' }], SYS);
  // [ADR-0131 D3/D4] The security catalog the gate reads.
  const QA_PKG = 'com.objectstack.qa.flow-system-identity';
  for (const name of ['qa_plain', 'qa_other']) {
    engine.registry.registerItem('permission', { name, label: name } as any, 'name' as any, QA_PKG);
  }
  engine.registry.registerItem('position', { name: 'qa_rep', label: 'Rep', permissionSets: ['qa_plain'] } as any, 'name' as any, QA_PKG);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      // The catalog reads a set by name (ADR-0150 D3): served from the same list.
      get: async (type: string, name: string) =>
        (type === 'permission' ? ([MEMBER, TENANT_ADMIN]).find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER, TENANT_ADMIN],
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'qa_member' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  return engine;
}

/** The stored row, read past the middleware; `null` when there is none. */
async function stored(engine: ObjectQL, object: string, id: string): Promise<Record<string, unknown> | null> {
  return ((await engine.findOne(object, { where: { id }, context: { isSystem: true } } as never)) as any) ?? null;
}

/** The refusal a write met, or `null` when it landed. */
async function refusal(write: () => Promise<unknown>): Promise<any> {
  try {
    await write();
    return null;
  } catch (e) {
    return e;
  }
}

function expectFlowSystemRefusal(err: any, object: string, operation: string): void {
  expect(err, `${operation} on ${object} was not refused`).not.toBe(null);
  expect(err.code).toBe('PERMISSION_DENIED');
  expect(err.statusCode ?? err.status).toBe(403);
  expect(err.details).toMatchObject({ object, operation });
  expect(err.message).toMatch(/flow that runs as system/);
  if (object === 'sys_user_position' || object === 'sys_user_permission_set') {
    expect(err.message).toMatch(/runAs to 'user'/);
  } else {
    expect(err.message).toMatch(/organization endpoints/);
  }
}

const OBJECTS = [...FLOW_SYSTEM_IDENTITY_WRITE_OBJECTS];

/** A `runAs: 'system'` hook's api context, fired by a user's write. */
const HOOK_SYSTEM = markAppAutomationElevation({ isSystem: true, userId: ADMIN, tenantId: 'org_default', accessible_org_ids: ['org_default'] }, 'hook');
/** An action body's context, invoked by a user. */
const ACTION_SYSTEM = markAppAutomationElevation({ isSystem: true, userId: ADMIN, tenantId: 'org_default', accessible_org_ids: ['org_default'] }, 'action');
/** A scheduled job's context, as the job binder builds it: system, for no user, as the organization it declares or as none. */
const JOB_SYSTEM = appAuthoredSystemContext('job', { tenantId: 'org_default' });
const JOB_SYSTEM_NO_ORG = appAuthoredSystemContext('job');

describe('the predicate: isSystem AND flowRunId, the D12 gate\'s verbs, the four objects', () => {
  it('names exactly the four identity-assignment objects', () => {
    expect(OBJECTS.sort()).toEqual(['sys_invitation', 'sys_member', 'sys_user_permission_set', 'sys_user_position']);
  });

  for (const object of OBJECTS) {
    for (const operation of GOVERNED_OPERATIONS) {
      it(`refuses '${operation}' on ${object} from a flow's system context`, () => {
        let err: any = null;
        try {
          assertFlowSystemIdentityWriteAllowed({ object, operation, context: FLOW_SYSTEM });
        } catch (e) {
          err = e;
        }
        expectFlowSystemRefusal(err, object, operation);
      });
    }
  }

  it('passes a system context without a run, a run without isSystem, reads, and other objects', () => {
    for (const object of OBJECTS) {
      for (const operation of GOVERNED_OPERATIONS) {
        expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation, context: SEEDER })).not.toThrow();
        expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation, context: { ...SEEDER, flowRunId: '' } })).not.toThrow();
        expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation, context: FLOW_USER_ADMIN })).not.toThrow();
        expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation })).not.toThrow();
      }
      for (const operation of ['find', 'findOne', 'count', 'aggregate']) {
        expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation, context: FLOW_SYSTEM })).not.toThrow();
      }
    }
    for (const object of ['sys_user', 'sys_business_unit', 'sys_organization', 'qa_note']) {
      expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation: 'insert', context: FLOW_SYSTEM })).not.toThrow();
    }
  });
});

describe("a flow's system context: governed writes to the four objects are refused through the middleware", () => {
  for (const object of OBJECTS) {
    for (const [label, context] of [['user-triggered', FLOW_SYSTEM], ['user-less', FLOW_SYSTEM_USERLESS]] as const) {
      it(`${object}: insert, update and delete from a ${label} run are refused and the store does not move`, async () => {
        const engine = await boot();
        await engine.insert(object, ROWS[object]('seeded'), opts(SEEDER));
        const before = await stored(engine, object, 'seeded');

        expectFlowSystemRefusal(await refusal(() => engine.insert(object, ROWS[object]('born'), opts(context))), object, 'insert');
        expect(await stored(engine, object, 'born')).toBe(null);

        expectFlowSystemRefusal(
          await refusal(() => engine.update(object, EDITS[object], { where: { id: 'seeded' }, context: { ...context } } as never)),
          object,
          'update',
        );
        expectFlowSystemRefusal(
          await refusal(() => engine.delete(object, { where: { id: 'seeded' }, context: { ...context } } as never)),
          object,
          'delete',
        );
        expect(await stored(engine, object, 'seeded')).toEqual(before);
      });
    }
  }
});

describe('CONTROL: a system context without a run writes the four objects as before', () => {
  for (const object of OBJECTS) {
    it(`${object}: the seeder's insert, update and delete land`, async () => {
      const engine = await boot();
      await engine.insert(object, ROWS[object]('seeded'), opts(SEEDER));
      expect(await stored(engine, object, 'seeded')).toMatchObject({ id: 'seeded' });

      await engine.update(object, EDITS[object], { where: { id: 'seeded' }, context: { ...SEEDER } } as never);
      expect(await stored(engine, object, 'seeded')).toMatchObject(EDITS[object]);

      await engine.delete(object, { where: { id: 'seeded' }, context: { ...SEEDER } } as never);
      expect(await stored(engine, object, 'seeded')).toBe(null);
    });
  }
});

describe("CONTROL: a flow's system context still reads the four objects and writes every other object", () => {
  it('reads each of the four objects', async () => {
    const engine = await boot();
    for (const object of OBJECTS) {
      await engine.insert(object, ROWS[object]('seeded'), opts(SEEDER));
      const rows = (await engine.find(object, { where: { id: 'seeded' }, context: { ...FLOW_SYSTEM } } as never)) as any[];
      expect(rows.map((r) => r.id), object).toEqual(['seeded']);
    }
  });

  it('writes an ordinary object and an identity object outside the four', async () => {
    const engine = await boot();
    await engine.insert('qa_note', { id: 'note_1', title: 'Note' }, opts(FLOW_SYSTEM));
    await engine.update('qa_note', { title: 'Edited' }, { where: { id: 'note_1' }, context: { ...FLOW_SYSTEM } } as never);
    expect(await stored(engine, 'qa_note', 'note_1')).toMatchObject({ title: 'Edited' });

    await engine.insert('sys_business_unit', { id: 'bu_west', name: 'west', parent_business_unit_id: 'bu_hq' }, opts(FLOW_SYSTEM));
    expect(await stored(engine, 'sys_business_unit', 'bu_west')).toMatchObject({ name: 'west' });
  });
});

describe("a runAs:'user' run's context is judged by the D12 gate as the user it acts for", () => {
  for (const object of ['sys_user_position', 'sys_user_permission_set']) {
    it(`${object}: a tenant-level administrator's grant is admitted and records that user as granted_by`, async () => {
      const engine = await boot();
      await engine.insert(object, ROWS[object]('granted'), opts(FLOW_USER_ADMIN));
      expect(await stored(engine, object, 'granted')).toMatchObject({ id: 'granted', granted_by: ADMIN });
    });

    it(`${object}: a plain member's grant is refused by the gate, not by the flow-system refusal`, async () => {
      const engine = await boot();
      const err = await refusal(() => engine.insert(object, ROWS[object]('granted'), opts(FLOW_USER_PLAIN)));
      expect(err, 'the plain member\'s grant landed').not.toBe(null);
      expect(err.code).toBe('PERMISSION_DENIED');
      expect(err.message).not.toMatch(/flow that runs as system/);
      // The gate's own refusal, judging the user the run acts for.
      expect(err.message).toMatch(/delegated adminScope \(ADR-0090 D12\)/);
      expect(err.details).toMatchObject({ object, operation: 'insert', userId: PLAIN });
      expect(await stored(engine, object, 'granted')).toBe(null);
    });
  }
});

describe('[#25653] the predicate also reads the app-automation elevation mark', () => {
  const ASSIGNMENT = new Set(['sys_user_position', 'sys_user_permission_set']);

  for (const [source, context, subject, prescription] of [
    ['hook', HOOK_SYSTEM, /a hook that runs as system \(runAs: 'system', a system context it inherits, or ctx\.api\.sudo\(\)\)/, /Set the hook's runAs to 'user' and leave ctx\.api\.sudo\(\) out/],
    ['action', ACTION_SYSTEM, /an action body \(an action body runs as system\)/, /a flow whose runAs is 'user'/],
    ['job', JOB_SYSTEM, /a job \(a job runs as system\)/, /A job acts for no user, so have a person make the grant, for example from a flow whose runAs is 'user'/],
    ['job with no organization', JOB_SYSTEM_NO_ORG, /a job \(a job runs as system\)/, /A job acts for no user/],
  ] as const) {
    for (const object of OBJECTS) {
      for (const operation of GOVERNED_OPERATIONS) {
        it(`refuses '${operation}' on ${object} from an ${source} elevation`, () => {
          let err: any = null;
          try {
            assertFlowSystemIdentityWriteAllowed({ object, operation, context });
          } catch (e) {
            err = e;
          }
          expect(err, `${operation} on ${object} was not refused`).not.toBe(null);
          expect(err.code).toBe('PERMISSION_DENIED');
          expect(err.statusCode ?? err.status).toBe(403);
          expect(err.details).toMatchObject({ object, operation });
          expect(err.message).toMatch(subject);
          expect(err.message).toMatch(ASSIGNMENT.has(object) ? prescription : /organization endpoints/);
        });
      }
    }
  }

  for (const object of OBJECTS) {
    it(`${object}: a job's insert, update and delete are refused through the middleware, the store does not move, and its read answers`, async () => {
      const engine = await boot();
      await engine.insert(object, ROWS[object]('seeded'), opts(SEEDER));
      const before = await stored(engine, object, 'seeded');
      for (const context of [JOB_SYSTEM, JOB_SYSTEM_NO_ORG]) {
        for (const write of [
          () => engine.insert(object, ROWS[object]('born'), opts(context)),
          () => engine.update(object, EDITS[object], { where: { id: 'seeded' }, context: { ...context } } as never),
          () => engine.delete(object, { where: { id: 'seeded' }, context: { ...context } } as never),
        ]) {
          const err = await refusal(write);
          expect({ code: err?.code, status: err?.statusCode ?? err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
          expect(err.message).toMatch(/a job runs as system/);
        }
        const rows = (await engine.find(object, { where: { id: 'seeded' }, context: { ...context } } as never)) as any[];
        expect(rows.map((row) => row.id)).toEqual(['seeded']);
      }
      expect(await stored(engine, object, 'born')).toBe(null);
      expect(await stored(engine, object, 'seeded')).toEqual(before);
    });
  }

  it('answers a context carrying both a run and a mark as the flow', () => {
    const both = markAppAutomationElevation({ ...FLOW_SYSTEM }, 'hook');
    for (const object of OBJECTS) {
      let err: any = null;
      try {
        assertFlowSystemIdentityWriteAllowed({ object, operation: 'insert', context: both });
      } catch (e) {
        err = e;
      }
      expectFlowSystemRefusal(err, object, 'insert');
    }
  });

  it('passes the mark without isSystem, reads under the mark, and other objects', () => {
    for (const source of ['hook', 'action', 'job'] as const) {
      const deElevated = markAppAutomationElevation({ isSystem: false, userId: ADMIN, permissions: ['qa_tenant_admin'] }, source);
      const elevated = { hook: HOOK_SYSTEM, action: ACTION_SYSTEM, job: JOB_SYSTEM }[source];
      for (const object of OBJECTS) {
        for (const operation of GOVERNED_OPERATIONS) {
          expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation, context: deElevated })).not.toThrow();
        }
        for (const operation of ['find', 'findOne', 'count', 'aggregate']) {
          expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation, context: elevated })).not.toThrow();
        }
      }
      for (const object of ['sys_user', 'sys_business_unit', 'sys_organization', 'qa_note']) {
        expect(() => assertFlowSystemIdentityWriteAllowed({ object, operation: 'insert', context: elevated })).not.toThrow();
      }
    }
  });

  it('reads a mark value outside the listed sources as no mark', () => {
    const forged = { isSystem: true, [Symbol.for('objectstack.core.appAutomationElevation')]: 'platform' };
    expect(() => assertFlowSystemIdentityWriteAllowed({ object: 'sys_member', operation: 'insert', context: forged as never })).not.toThrow();
  });
});

describe('[ruling record 6787890900] app-automation elevation does not change or delete an append-only object\'s rows', () => {
  /** The two append-only stand-ins `boot` registers, with a row and an edit each. */
  const LEDGERS: Record<string, { row: (id: string) => Record<string, unknown>; edit: Record<string, unknown> }> = {
    sys_audit_log: { row: (id) => ({ id, action: 'create', object_name: 'qa_note' }), edit: { action: 'delete' } },
    sys_activity: { row: (id) => ({ id, type: 'created', summary: 'Note created' }), edit: { summary: 'Note edited' } },
  };
  const LEDGER_NAMES = Object.keys(LEDGERS);
  const appendOnly = (object: string) => (LEDGER_NAMES.includes(object) ? { managedBy: 'append-only' } : { managedBy: 'platform' });

  const SOURCES = [
    ['flow', FLOW_SYSTEM, /from a flow that runs as system/],
    ['flow, user-less', FLOW_SYSTEM_USERLESS, /from a flow that runs as system/],
    ['hook', HOOK_SYSTEM, /from a hook that runs as system/],
    ['action', ACTION_SYSTEM, /from an action body/],
    ['job', JOB_SYSTEM, /from a job \(a job runs as system\)/],
    ['job with no organization', JOB_SYSTEM_NO_ORG, /from a job \(a job runs as system\)/],
  ] as const;

  function expectLedgerRefusal(err: any, object: string, operation: string, subject: RegExp): void {
    expect(err, `${operation} on ${object} was not refused`).not.toBe(null);
    expect(err.code).toBe('PERMISSION_DENIED');
    expect(err.statusCode ?? err.status).toBe(403);
    expect(err.details).toMatchObject({ object, operation, managedBy: 'append-only' });
    expect(err.message).toMatch(subject);
    expect(err.message).toMatch(new RegExp(`'${object}' is append-only`));
  }

  it('judges the verbs that change or remove a stored row', () => {
    expect([...APPEND_ONLY_REFUSED_OPERATIONS].sort()).toEqual(['delete', 'purge', 'restore', 'transfer', 'update']);
  });

  for (const [label, context, subject] of SOURCES) {
    for (const object of LEDGER_NAMES) {
      for (const operation of APPEND_ONLY_REFUSED_OPERATIONS) {
        it(`refuses '${operation}' on ${object} from a ${label} elevation`, () => {
          const err = (() => {
            try {
              assertAppAutomationAppendOnlyWriteAllowed({ object, operation, context }, appendOnly);
              return null;
            } catch (e) {
              return e;
            }
          })();
          expectLedgerRefusal(err, object, operation, subject);
        });
      }
    }
  }

  it('reads the bucket off the schema it is handed, never the object name', () => {
    const plain = () => ({ managedBy: 'platform' });
    const ledger = () => ({ managedBy: 'append-only' });
    expect(() => assertAppAutomationAppendOnlyWriteAllowed({ object: 'sys_audit_log', operation: 'update', context: FLOW_SYSTEM }, plain)).not.toThrow();
    expect(() => assertAppAutomationAppendOnlyWriteAllowed({ object: 'qa_journal', operation: 'update', context: FLOW_SYSTEM }, ledger)).toThrow(/'qa_journal' is append-only/);
    expect(() => assertAppAutomationAppendOnlyWriteAllowed({ object: 'qa_unknown', operation: 'delete', context: FLOW_SYSTEM }, () => undefined)).not.toThrow();
  });

  it('passes a platform writer, a run or a mark without isSystem, reads, and other objects, and asks no schema of a context it does not judge', () => {
    const schemaOf = vi.fn(appendOnly);
    const deElevated = markAppAutomationElevation({ isSystem: false, userId: ADMIN }, 'hook');
    for (const object of LEDGER_NAMES) {
      for (const operation of APPEND_ONLY_REFUSED_OPERATIONS) {
        for (const context of [SEEDER, { ...SEEDER, flowRunId: '' }, FLOW_USER_ADMIN, deElevated, undefined]) {
          expect(() => assertAppAutomationAppendOnlyWriteAllowed({ object, operation, context: context as never }, schemaOf)).not.toThrow();
        }
      }
    }
    expect(schemaOf).not.toHaveBeenCalled();
    for (const object of LEDGER_NAMES) {
      for (const operation of ['find', 'findOne', 'count', 'aggregate']) {
        expect(() => assertAppAutomationAppendOnlyWriteAllowed({ object, operation, context: FLOW_SYSTEM }, appendOnly)).not.toThrow();
      }
    }
    for (const operation of APPEND_ONLY_REFUSED_OPERATIONS) {
      expect(() => assertAppAutomationAppendOnlyWriteAllowed({ object: 'qa_note', operation, context: FLOW_SYSTEM }, appendOnly)).not.toThrow();
    }
  });

  describe('through the middleware, over a real engine: the store does not move', () => {
    for (const [label, context, subject] of SOURCES) {
      for (const object of LEDGER_NAMES) {
        it(`${object}: an update and a delete from a ${label} elevation are refused`, async () => {
          const engine = await boot();
          await engine.insert(object, LEDGERS[object].row('seeded'), opts(SEEDER));
          const before = await stored(engine, object, 'seeded');

          expectLedgerRefusal(
            await refusal(() => engine.update(object, LEDGERS[object].edit, { where: { id: 'seeded' }, context: { ...context } } as never)),
            object, 'update', subject,
          );
          expectLedgerRefusal(
            await refusal(() => engine.delete(object, { where: { id: 'seeded' }, context: { ...context } } as never)),
            object, 'delete', subject,
          );
          expect(await stored(engine, object, 'seeded')).toEqual(before);
        });
      }
    }

    it("CONTROL: a platform writer's system context updates and deletes both ledgers as before", async () => {
      const engine = await boot();
      for (const object of LEDGER_NAMES) {
        await engine.insert(object, LEDGERS[object].row('swept'), opts(SEEDER));
        await engine.update(object, LEDGERS[object].edit, { where: { id: 'swept' }, context: { ...SEEDER } } as never);
        expect(await stored(engine, object, 'swept')).toMatchObject(LEDGERS[object].edit);
        await engine.delete(object, { where: { id: 'swept' }, context: { ...SEEDER } } as never);
        expect(await stored(engine, object, 'swept')).toBe(null);
      }
    });

    it("CONTROL: the same elevations still read both ledgers and update and delete an ordinary object", async () => {
      const engine = await boot();
      for (const object of LEDGER_NAMES) await engine.insert(object, LEDGERS[object].row('seeded'), opts(SEEDER));
      for (const [label, context] of SOURCES) {
        for (const object of LEDGER_NAMES) {
          const rows = (await engine.find(object, { where: { id: 'seeded' }, context: { ...context } } as never)) as any[];
          expect(rows.map((r) => r.id), `${label} reading ${object}`).toEqual(['seeded']);
        }
        await engine.insert('qa_note', { id: 'note_1', title: 'Note' }, opts(SEEDER));
        await engine.update('qa_note', { title: 'Edited' }, { where: { id: 'note_1' }, context: { ...context } } as never);
        expect(await stored(engine, 'qa_note', 'note_1'), label).toMatchObject({ title: 'Edited' });
        await engine.delete('qa_note', { where: { id: 'note_1' }, context: { ...context } } as never);
        expect(await stored(engine, 'qa_note', 'note_1'), label).toBe(null);
      }
    });
  });
});

describe("[seat decision on the contract review] an elevated automation's delete of a record a ledger row references is refused whole", () => {
  const CLEANUP = /deleting this record would change a record in an append-only ledger that references it \('sys_activity'\.actor_id\)/;

  it('names the delete, the referencing ledger and the rule, not the ledger write the author never wrote', () => {
    const context = {
      ...FLOW_SYSTEM,
      __referentialFieldClear: true,
      __referentialFieldClearCause: { object: 'sys_user', id: 'usr_departed', referencingObject: 'sys_activity', referencingId: 'act_1', field: 'actor_id' },
    };
    let err: any = null;
    try {
      assertAppAutomationAppendOnlyWriteAllowed(
        { object: 'sys_activity', operation: 'update', context, referentialClear: { kind: 'clear', field: 'actor_id' } },
        () => ({ managedBy: 'append-only' }),
      );
    } catch (e) {
      err = e;
    }
    expect(err?.code).toBe('PERMISSION_DENIED');
    expect(err?.statusCode ?? err?.status).toBe(403);
    expect(err.message).toMatch(/deleting a 'sys_user' record from a flow that runs as system \(runAs: 'system'\) is refused/);
    expect(err.message).toMatch(CLEANUP);
    expect(err.message).toMatch(/an insert is not judged by it/);
    expect(err.message).toMatch(/Keep the record/);
    expect(err.message).not.toMatch(/usr_departed|act_1/);
    expect(err.details).toMatchObject({ operation: 'delete', object: 'sys_user', referencingObject: 'sys_activity', field: 'actor_id' });
  });

  it('a write that is not the clean-up itself is named as the write it is, though it carries the clean-up\'s context keys', () => {
    const context = {
      ...FLOW_SYSTEM,
      __referentialFieldClear: true,
      __referentialFieldClearCause: { object: 'sys_user', id: 'usr_departed', referencingObject: 'qa_note', referencingId: 'note_1', field: 'author' },
    };
    let err: any = null;
    try {
      assertAppAutomationAppendOnlyWriteAllowed({ object: 'sys_activity', operation: 'update', context }, () => ({ managedBy: 'append-only' }));
    } catch (e) {
      err = e;
    }
    expect(err?.code).toBe('PERMISSION_DENIED');
    expect(err.details).toMatchObject({ operation: 'update', object: 'sys_activity', managedBy: 'append-only' });
    expect(err.message).toMatch(/'update' on 'sys_activity' from a flow that runs as system/);
    expect(err.message).not.toMatch(/deleting/);
  });

  for (const [label, context] of [['flow', FLOW_SYSTEM], ['hook', HOOK_SYSTEM], ['action', ACTION_SYSTEM], ['job', JOB_SYSTEM]] as const) {
    it(`a ${label} elevation's delete is refused with 403, and neither the record nor the ledger row moves`, async () => {
      const engine = await boot();
      await engine.insert('sys_user', { id: 'usr_departed', name: 'usr_departed' }, opts(SEEDER));
      await engine.insert('sys_activity', { id: 'act_1', type: 'created', summary: 'Note created', actor_id: 'usr_departed' }, opts(SEEDER));
      const ledgerBefore = await stored(engine, 'sys_activity', 'act_1');

      const err = await refusal(() => engine.delete('sys_user', { where: { id: 'usr_departed' }, context: { ...context } } as never));
      expect(err, 'the delete landed').not.toBe(null);
      expect(err.code).toBe('PERMISSION_DENIED');
      expect(err.statusCode ?? err.status).toBe(403);
      expect(err.message).toMatch(CLEANUP);

      expect(await stored(engine, 'sys_user', 'usr_departed')).toMatchObject({ id: 'usr_departed' });
      expect(await stored(engine, 'sys_activity', 'act_1')).toEqual(ledgerBefore);
    });
  }

  it("CONTROL: a platform writer's delete of the same record lands and clears the ledger row's reference", async () => {
    const engine = await boot();
    await engine.insert('sys_user', { id: 'usr_departed', name: 'usr_departed' }, opts(SEEDER));
    await engine.insert('sys_activity', { id: 'act_1', type: 'created', summary: 'Note created', actor_id: 'usr_departed' }, opts(SEEDER));

    await engine.delete('sys_user', { where: { id: 'usr_departed' }, context: { ...SEEDER } } as never);

    expect(await stored(engine, 'sys_user', 'usr_departed')).toBe(null);
    expect(await stored(engine, 'sys_activity', 'act_1')).toMatchObject({ id: 'act_1', actor_id: null });
  });
});

describe('an elevated automation\'s insert into an append-only object is told, once, to use the platform doors', () => {
  const schemaOf = (object: string) => (object === 'sys_activity' ? { managedBy: 'append-only' } : { managedBy: 'user' });
  const hook = markAppAutomationElevation({ isSystem: true }, 'hook');
  afterEach(() => resetAppAutomationAppendOnlyInsertWarnings());

  it('names ctx.email.send and ctx.activity.append, once per elevation and object', () => {
    const warn = vi.fn();
    const op = { object: 'sys_activity', operation: 'insert', context: hook };
    const line = warnAppAutomationAppendOnlyInsert(op, schemaOf, warn);
    expect(line).toMatch(/Deprecated/);
    expect(line).toMatch(/ctx\.email\.send/);
    expect(line).toMatch(/ctx\.activity\.append/);
    expect(warnAppAutomationAppendOnlyInsert(op, schemaOf, warn)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    const action = markAppAutomationElevation({ isSystem: true }, 'action');
    expect(warnAppAutomationAppendOnlyInsert({ ...op, context: action }, schemaOf, warn)).toBeDefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warnAppAutomationAppendOnlyInsert({ ...op, context: JOB_SYSTEM }, schemaOf, warn)).toMatch(/from a job \(a job runs as system\)/);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('CONTROL: says nothing for an unelevated insert, another verb, or another object', () => {
    const warn = vi.fn();
    expect(warnAppAutomationAppendOnlyInsert({ object: 'sys_activity', operation: 'insert', context: { isSystem: true } }, schemaOf, warn)).toBeUndefined();
    expect(warnAppAutomationAppendOnlyInsert({ object: 'sys_activity', operation: 'find', context: hook }, schemaOf, warn)).toBeUndefined();
    expect(warnAppAutomationAppendOnlyInsert({ object: 'crm_note', operation: 'insert', context: hook }, schemaOf, warn)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});

/**
 * The platform's own ledger rows are not the automation's insert.
 *
 * Every audited write is followed by the audit writer's `sys_audit_log` row
 * and its `sys_activity` mirror (plugin-audit `persistAuditTrailRow`). Those
 * rows are the platform's, written by the service that owns both objects, so
 * the elevation that judges an automation's insert into an append-only object
 * must not read them as the automation's — whatever context the audited write
 * ran under. A body's own insert into `sys_activity` still is the body's.
 *
 * Real stack: an `ObjectKernel` with `ObjectQLPlugin` over better-sqlite3,
 * the real `AuditPlugin` (its shipped `sys_audit_log` and `sys_activity`) and
 * the real `SecurityPlugin`; the body's `ctx.api` is `createContext` over the
 * context `buildActionExecutionContext` builds (the envelope, `isSystem`, the
 * `'action'` mark).
 */
describe("the platform's own audit and activity rows for an elevated automation's write", () => {
  const ORG = 'org_ledger';
  const INVOKER = 'usr_ledger_invoker';
  const NOTE = 'qa_ledger_note';
  const SYSTEM = { isSystem: true, tenantId: ORG } as const;
  /** The invoker may create notes, so a `runAs: 'user'` run's insert lands as theirs. */
  const WRITER = PermissionSetSchema.parse({
    name: 'qa_ledger_writer',
    objects: { [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  });
  // The invoker's membership set rides the envelope, as the request resolver carries it.
  const envelope = { userId: INVOKER, tenantId: ORG, positions: [], permissions: [WRITER.name], accessible_org_ids: [ORG] };
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let warn: ReturnType<typeof vi.fn>;

  const ELEVATED: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['an action body', markAppAutomationElevation({ ...envelope, isSystem: true }, 'action')],
    ["a hook that runs as system", markAppAutomationElevation({ ...envelope, isSystem: true }, 'hook')],
    ['a scheduled job', appAuthoredSystemContext('job', { tenantId: ORG })],
    ["a flow that runs as system", { ...envelope, isSystem: true, actor: 'svc:flow:qa_ledger', flowRunId: 'run_ledger' }],
    // Not elevated itself: the ledger writer's own elevation must not make it one.
    ["a flow that runs as the user", { ...envelope, isSystem: false, flowRunId: 'run_ledger_user' }],
  ];

  beforeAll(async () => {
    const driver: Plugin = {
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) {
        ctx.registerService('driver.default', new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
      },
    };
    const objects: Plugin = {
      name: 'test.objects', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
          id: 'test.platform-ledger-rows', namespace: 'qa_ledger', version: '1.0.0', type: 'plugin', name: 'Platform ledger rows',
          objects: [
            SysUser, SysMember, SysOrganization,
            { name: NOTE, label: 'Note', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } },
          ],
        });
      },
    };
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(driver);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objects);
    await kernel.use(new AuditPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...defaultPermissionSets, WRITER], fallbackPermissionSet: 'member_default' }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    await ql.insert('sys_organization', { id: ORG, name: 'Ledger', slug: 'ledger' }, { context: SYSTEM } as never);
    await ql.insert('sys_user', { id: INVOKER, name: 'Invoker', email: 'invoker@ledger.test', email_verified: true }, { context: SYSTEM } as never);
    await ql.insert('sys_member', { user_id: INVOKER, organization_id: ORG, role: 'member' }, { context: SYSTEM } as never);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  beforeEach(() => {
    resetAppAutomationAppendOnlyInsertWarnings();
    // The SecurityPlugin's middleware warns through the kernel's logger.
    warn = vi.spyOn((kernel as any).logger, 'warn') as never;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetAppAutomationAppendOnlyInsertWarnings();
  });

  const deprecations = () =>
    warn.mock.calls.map((c) => String(c[0])).filter((line) => line.includes('Deprecated: inserting into'));
  const ledgerRows = async (object: 'sys_audit_log' | 'sys_activity', recordId: string) =>
    ((await ql.find(object, { where: { record_id: recordId }, context: SYSTEM } as never)) as Array<Record<string, unknown>>);

  for (const [subject, context] of ELEVATED) {
    it(`${subject}'s insert of a record leaves its audit and activity rows, and no deprecation for them`, async () => {
      const id = `note_${subject.replace(/\W+/g, '_')}`;
      await (ql as any).createContext(context).object(NOTE).insert({ id, name: id });

      expect(deprecations()).toEqual([]);
      expect(await ledgerRows('sys_audit_log', id)).toEqual([expect.objectContaining({ action: 'create', object_name: NOTE })]);
      expect(await ledgerRows('sys_activity', id)).toEqual([expect.objectContaining({ object_name: NOTE })]);
    });
  }

  it("CONTROL: an action body's own insert into sys_activity, through its own sudo(), is still the body's", async () => {
    const [, action] = ELEVATED[0];
    await (ql as any).createContext(action).sudo().object('sys_activity').insert({
      type: 'note', summary: 'Written by the body', object_name: NOTE, record_id: 'note_body_own', organization_id: ORG,
    });

    const lines = deprecations();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/inserting into 'sys_activity' from an action body/);
  });
});
