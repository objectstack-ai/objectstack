// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42434] The operations batch of `security/explain` (`explainOperations`)
// answers, for each operation, exactly what the singular `explain` answers for
// it, and settles the caller and the explained principal once for the call.
//
// ## What is pinned
//
// 1. AGREEMENT. For every asker, object and record (none, a visible row, an
//    excluded row, a missing row), `answers[i]` is the settled outcome of
//    `explain` for `operations[i]`: a decision where the singular call
//    decides, the same refusal where it refuses. Askers: the member itself (a
//    human, whose grants the explainer resolves fresh), an administrator who
//    reads every row, one held to the member's read policy, the system, and a
//    caller with no `manage_users` explaining the member (refused).
// 2. ONE PASS. The caller's and the explained principal's grant rows and
//    membership rows are read as often for five operations as for one: that
//    per-operation repetition is what the record page paid on every open.
// 3. THE CALL ITSELF. An empty operation list is refused; a duplicated
//    operation is answered at each of its positions.
//
// The real `SecurityPlugin`, `SharingService` and sharing middleware over a
// real `ObjectQL` and SQL driver (better-sqlite3, in memory), asked through
// the registered `security` service, the member the REST door calls.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';
import type { ExplainDecision, ExplainOperation } from '@objectstack/spec/security';
import { SysOrganization, SysUser, SysMember } from '@objectstack/platform-objects/identity';

import { SysPosition } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const BOARD = 'qa_eo_board';
const LINE = 'qa_eo_line';
const MEMBER = 'usr_eo_member';
const OTHER = 'usr_eo_other';
const ORG = 'org_eo';

const MEMBER_SET = PermissionSetSchema.parse({
  name: 'qa_eo_member',
  objects: {
    [BOARD]: { allowRead: true, allowEdit: true, allowDelete: true, allowTransfer: true, allowExport: true },
    [LINE]: {
      allowRead: true, allowEdit: true, allowDelete: true, allowTransfer: true, allowExport: true,
      readScope: 'unit', writeScope: 'own',
    },
  },
  fields: { [`${LINE}.name`]: { readable: true, editable: false, when: "stage == 'locked'" } },
  rowLevelSecurity: [
    { name: 'qa_eo_reads_open_only', object: BOARD, operation: 'select', using: "name == 'open'" },
    { name: 'qa_eo_updates_any', object: BOARD, operation: 'update', using: "name != 'nothing'" },
    { name: 'qa_eo_deletes_any', object: BOARD, operation: 'delete', using: "name != 'nothing'" },
    { name: 'qa_eo_line_updates_unlocked', object: LINE, operation: 'update', using: "stage != 'locked'" },
  ],
});
const USER_ADMIN_SET = PermissionSetSchema.parse({
  name: 'qa_eo_user_admin',
  objects: { [BOARD]: { allowRead: true }, [LINE]: { allowRead: true, readScope: 'org' } },
  systemPermissions: ['manage_users', 'view_all_data'],
});
const USERS_ONLY_SET = PermissionSetSchema.parse({ name: 'qa_eo_users_only', objects: {}, systemPermissions: ['manage_users'] });

// The address states where the set is held, as the request prelude's do: a
// context that states none has its holder's grants read again per operation.
const SELF = {
  userId: MEMBER, tenantId: ORG, positions: [] as string[], permissions: [MEMBER_SET.name], principalKind: 'human',
  permissionSetAddresses: [{ packageId: null, name: MEMBER_SET.name, posts: [{ position: null, unit: null }] }],
};
const ADMIN = { userId: 'usr_eo_admin', tenantId: ORG, positions: [] as string[], permissions: [USER_ADMIN_SET.name] };
const BLIND_ADMIN = {
  userId: 'usr_eo_blind', tenantId: ORG, positions: [] as string[], permissions: [MEMBER_SET.name, USERS_ONLY_SET.name],
};
const SYSTEM = { isSystem: true, tenantId: ORG };
const ASKERS: Array<[string, Record<string, unknown>]> = [
  ['the member itself', SELF],
  ['an administrator who reads every row', ADMIN],
  ['an administrator held to the member read policy', BLIND_ADMIN],
  ['the system', SYSTEM],
];

const VERBS: ExplainOperation[] = ['read', 'export', 'update', 'delete', 'transfer'];

let engine: ObjectQL;
let plugin: SecurityPlugin;
let security: {
  explain: (request: Record<string, unknown>, ctx?: unknown) => Promise<ExplainDecision>;
  explainOperations: (request: Record<string, unknown>, ctx?: unknown) => Promise<ReadonlyArray<PromiseSettledResult<ExplainDecision>>>;
};
/** Engine reads, by `<verb> <object>`, while counting is on. */
let reads: Map<string, number> | undefined;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.explain-operations-batch',
    name: 'Explain: several operations in one call answer what one call each answers',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      SysPosition, SysPermissionSet, SysPositionPermissionSet, SysUserPosition, SysUserPermissionSet,
      SysOrganization, SysUser, SysMember, SysRecordShare,
      {
        name: BOARD,
        label: 'Board',
        sharingModel: 'public_read_write',
        tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          name: { name: 'name', type: 'text' },
          owner_id: { name: 'owner_id', type: 'text' },
        },
      },
      {
        name: LINE,
        label: 'Line',
        sharingModel: 'private',
        tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          name: { name: 'name', type: 'text' },
          stage: { name: 'stage', type: 'text' },
          owner_id: { name: 'owner_id', type: 'text' },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  // The organization-less catalogue row below exists only on a store built
  // before 18.x (ADR-0131 D1 makes a fresh tenant column NOT NULL).
  await relaxTenantColumns(engine, ['sys_permission_set']);

  const e = engine as unknown as { insert: (o: string, row: unknown, opts: never) => Promise<unknown> };
  for (const id of [MEMBER, OTHER, ADMIN.userId, BLIND_ADMIN.userId]) {
    await e.insert('sys_user', { id, name: `Person ${id}`, email: `${id}@example.test` }, SYS);
  }
  // The member's grant as the explainer resolves it: a grant row naming a
  // catalogue row; what the set confers is declared in metadata.
  const residue = (o: string, row: Record<string, unknown>) => (engine as any).getDriver(o).create(o, row);
  await residue('sys_permission_set', {
    id: 'ps_eo_member', name: MEMBER_SET.name, label: MEMBER_SET.name, organization_id: null, managed_by: 'admin',
    active: true, object_permissions: JSON.stringify({}), system_permissions: JSON.stringify([]),
  });
  await residue('sys_user_permission_set', {
    id: 'ups_eo_member', user_id: MEMBER, permission_set: MEMBER_SET.name, organization_id: ORG,
  });
  await e.insert(BOARD, [
    { id: 'b_hidden', name: 'hidden', owner_id: OTHER },
    { id: 'b_open', name: 'open', owner_id: OTHER },
  ], SYS);
  await e.insert(LINE, [
    { id: 'l_mine', name: 'mine', stage: 'open', owner_id: MEMBER },
    { id: 'l_shared', name: 'shared', stage: 'open', owner_id: OTHER },
    { id: 'l_theirs', name: 'theirs', stage: 'open', owner_id: OTHER },
    { id: 'l_locked', name: 'locked', stage: 'locked', owner_id: MEMBER },
  ], SYS);
  await e.insert('sys_record_share', [{
    id: 'shr_eo_edit', object_name: LINE, record_id: 'l_shared', recipient_type: 'user', recipient_id: MEMBER,
    access_level: 'edit', source: 'manual', organization_id: ORG, created_at: new Date().toISOString(),
  }], SYS);

  const sets = [MEMBER_DEFAULT, MEMBER_SET, USER_ADMIN_SET, USERS_ONLY_SET];
  let sharing: SharingService | undefined;
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission' ? sets.find((s) => s.name === name) ?? null : engine.getSchema(name) ?? null,
      list: async () => sets,
    },
    get sharing() { return sharing; },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
  security = services.security as typeof security;
  sharing = new SharingService({ engine: engine as never, securityService: () => security as never });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as never, { object: '*' });

  for (const verb of ['find', 'findOne'] as const) {
    const original = (engine as any)[verb].bind(engine);
    (engine as any)[verb] = (object: string, ...rest: unknown[]) => {
      if (reads) reads.set(`${verb} ${object}`, (reads.get(`${verb} ${object}`) ?? 0) + 1);
      return original(object, ...rest);
    };
  }
});

afterAll(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
});


/** `asker` explains the member: a self-explanation for `SELF`, explaining another user for everyone else. */
const subject = (asker: Record<string, unknown>) => (asker === SELF ? {} : { userId: MEMBER });

const settle = (p: Promise<ExplainDecision>): Promise<PromiseSettledResult<ExplainDecision>> =>
  p.then((value) => ({ status: 'fulfilled' as const, value }), (reason) => ({ status: 'rejected' as const, reason }));

/** A settled answer as comparable data: a refusal by its name, code and message. */
const plain = (answer: PromiseSettledResult<ExplainDecision>) =>
  answer.status === 'fulfilled'
    ? { decision: answer.value }
    : { refused: { name: answer.reason?.name, code: answer.reason?.code, message: String(answer.reason?.message) } };

const STRANGER = { userId: OTHER, tenantId: ORG, positions: [] as string[], permissions: [MEMBER_SET.name], principalKind: 'human' };
const EVERY_ASKER: Array<[string, Record<string, unknown>]> = [...ASKERS, ['a caller without manage_users', STRANGER]];
const RECORDS: Record<string, Array<string | undefined>> = {
  [BOARD]: [undefined, 'b_open', 'b_hidden', 'b_nonexistent'],
  [LINE]: [undefined, 'l_mine', 'l_shared', 'l_theirs', 'l_locked', 'l_nonexistent'],
};

describe('[#42434] security/explainOperations answers what one explain per operation answers', () => {
  for (const [who, asker] of EVERY_ASKER) {
    for (const object of [BOARD, LINE]) {
      for (const recordId of RECORDS[object]!) {
        it(`${who}, ${object}${recordId ? ` record ${recordId}` : ''}: answers[i] is explain of operations[i]`, async () => {
          const record = recordId ? { recordId } : {};
          let together: ReadonlyArray<PromiseSettledResult<ExplainDecision>> | undefined;
          let refusedWhole: unknown;
          try {
            together = await security.explainOperations({ object, operations: VERBS, ...subject(asker), ...record }, { ...asker });
          } catch (error) {
            refusedWhole = error;
          }
          const singular = await Promise.all(VERBS.map((operation) =>
            settle(security.explain({ object, operation, ...subject(asker), ...record }, { ...asker }))));
          if (refusedWhole !== undefined) {
            // A refusal of the call itself is what each singular call refuses.
            const refusal = plain({ status: 'rejected', reason: refusedWhole });
            expect(singular.map(plain)).toEqual(VERBS.map(() => refusal));
            return;
          }
          expect(together!.map(plain)).toEqual(singular.map(plain));
        });
      }
    }
  }

  it('the agreement is not vacuous: the stranger is refused, and the member gets decisions that differ by operation', async () => {
    await expect(
      security.explainOperations({ object: LINE, operations: ['read'], userId: MEMBER }, { ...STRANGER }),
    ).rejects.toThrow();
    const answers = await security.explainOperations({ object: LINE, operations: VERBS, recordId: 'l_shared' }, { ...SELF });
    expect(answers.every((a) => a.status === 'fulfilled')).toBe(true);
    const decisions = answers.map((a) => (a as PromiseFulfilledResult<ExplainDecision>).value);
    expect(decisions.map((d) => d.operation)).toEqual(VERBS);
    expect(new Set(decisions.map((d) => JSON.stringify(d.record))).size).toBeGreaterThan(1);
  });

  it('refuses an empty operation list, and answers a duplicated operation at each of its positions', async () => {
    await expect(security.explainOperations({ object: LINE, operations: [] }, { ...SELF })).rejects.toThrow();
    const answers = await security.explainOperations({ object: LINE, operations: ['update', 'read', 'update'], recordId: 'l_mine' }, { ...SELF });
    expect(answers.map((a) => a.status === 'fulfilled' && a.value.operation)).toEqual(['update', 'read', 'update']);
    expect(answers[0]).toEqual(answers[2]);
  });

  it('refuses a request that carries recordIds, loudly, rather than answering records × operations', async () => {
    // `ExplainOperationsRequest` drops `recordIds`; an untyped caller that sends it anyway is refused.
    const request = { object: LINE, operations: ['read', 'update'], recordIds: ['l_mine'] } as unknown as Parameters<typeof security.explainOperations>[0];
    await expect(security.explainOperations(request, { ...SELF })).rejects.toThrow(/recordIds is not accepted/);
  });
});

describe('[#42434] security/explainOperations reads the caller and the principal once, not once per operation', () => {
  // The grant and membership reads that settle who the caller and the
  // principal are. (The person row each decision's Principal line labels,
  // `findOne sys_user` under the asker's context, is part of each answer, as
  // it is of each singular one, so it is not counted here.)
  const PRINCIPAL_READS = ['find sys_user_permission_set', 'find sys_user_position', 'find sys_member'];

  const countReads = async (run: () => Promise<unknown>): Promise<Record<string, number>> => {
    const counted = new Map<string, number>();
    reads = counted;
    try {
      await run();
    } finally {
      reads = undefined;
    }
    return Object.fromEntries(PRINCIPAL_READS.map((k) => [k, counted.get(k) ?? 0]));
  };

  for (const [who, asker] of [['the member itself', SELF], ['an administrator', ADMIN]] as const) {
    it(`${who}: five operations read the grants and memberships exactly as one operation does`, async () => {
      const one = await countReads(() =>
        security.explainOperations({ object: LINE, operations: ['update'], recordId: 'l_mine', ...subject(asker) }, { ...asker }));
      const five = await countReads(() =>
        security.explainOperations({ object: LINE, operations: VERBS, recordId: 'l_mine', ...subject(asker) }, { ...asker }));
      const singular = await countReads(() => Promise.all(VERBS.map((operation) =>
        security.explain({ object: LINE, operation, recordId: 'l_mine', ...subject(asker) }, { ...asker }))));
      // The control: one operation does read the principal, and one explain per
      // operation reads it once per operation.
      expect(Object.values(one).some((n) => n > 0), JSON.stringify(one)).toBe(true);
      expect(five).toEqual(one);
      expect(singular['find sys_user_permission_set']).toBe(VERBS.length * one['find sys_user_permission_set']!);
    });
  }
});
