// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39225] A caller the read door refuses gets that one refusal from every
 * by-id write it addresses — its own row, another user's row and an id naming
 * none — on every OWD (#21829 ruling B, as the predicate leg already answers).
 *
 * The object's read is gated on a capability the writer lacks and its writes
 * are not (ADR-0066 ⑤): the one shape in which the write door admits a caller
 * the read door refuses. Before this file, step 2.7's answer followed the
 * row's sharing verdict: the writer's own row (sharing `allow`, the platform
 * floor dropped, no write-class filter left) met the read door's refusal,
 * while another user's row and a missing id (the floor kept, the caller-context
 * re-read refused) met the record-level `record_access_denied` — so only the
 * caller's own row answered differently.
 *
 * One real stack: an `ObjectKernel` with `ObjectQLPlugin` over better-sqlite3,
 * the real `SecurityPlugin` and the real `SharingServicePlugin`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_rr1';
/** The writer: holds the object grant, lacks the read capability. */
const WRITER = 'usr_rr1_writer';
/** Owns and created the "another user's row". */
const OTHER = 'usr_rr1_other';
const READ_CAP = 'qa_rr1_read_cap';

const OWDS = ['private', 'public_read', 'public_read_write'] as const;
const objectFor = (owd: (typeof OWDS)[number]) => `qa_rr1_${owd}`;
const OBJECTS = OWDS.map(objectFor);

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const WRITER_SET = PermissionSetSchema.parse({
  name: 'qa_rr1_writer',
  objects: Object.fromEntries(OBJECTS.map((o) => [o, { ...CRUD }])),
});
const READER_SET = PermissionSetSchema.parse({
  name: 'qa_rr1_reader',
  objects: Object.fromEntries(OBJECTS.map((o) => [o, { ...CRUD }])),
  systemPermissions: [READ_CAP],
});

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const SYS = { context: SYSTEM } as never;
const member = (userId: string, set: string) => ({ userId, tenantId: ORG, positions: ['org_member'], permissions: [set] });

type Outcome = { kind: 'landed' } | { kind: 'refused'; code?: string; status?: number; message?: string };
const outcomeOf = (p: Promise<unknown>): Promise<Outcome> =>
  p.then(
    () => ({ kind: 'landed' as const }),
    (e: { code?: unknown; status?: unknown; statusCode?: unknown; message?: unknown } | null) => {
      const status = e?.statusCode ?? e?.status;
      return {
        kind: 'refused' as const,
        code: e?.code == null ? undefined : String(e.code),
        status: status == null ? undefined : Number(status),
        message: e?.message == null ? undefined : String(e.message),
      };
    },
  );
/** The answer with the caller-supplied id written out, so answers for two ids compare. */
const withoutId = (o: Outcome, id: string): Outcome =>
  o.kind === 'refused' && o.message ? { ...o, message: o.message.split(id).join('ID') } : o;

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function fixturePlugin(): Plugin {
  return {
    name: 'test.rr1.fixture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.by-id-write-read-refused-one-answer',
        namespace: 'qa_rr1',
        version: '1.0.0',
        type: 'plugin',
        name: 'a read-gated, write-open object on every OWD',
        objects: [
          SysUser, SysMember, SysOrganization,
          ...OWDS.map((owd) => ({
            name: objectFor(owd),
            label: `Gated ${owd}`,
            sharingModel: owd,
            requiredPermissions: { read: [READ_CAP] },
            fields: { name: { type: 'text', label: 'Name' } },
          })),
        ],
      });
    },
  };
}

describe('[#39225] a caller the read door refuses gets one refusal from every by-id write, on every OWD', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let seq = 0;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(fixturePlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, WRITER_SET, READER_SET],
      fallbackPermissionSet: 'member_default',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');

    await ql.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' }, SYS);
    for (const userId of [WRITER, OTHER]) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true }, SYS);
      await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role: 'member' }, SYS);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const seed = async (object: string, owner: string) => {
    const id = `rr1_${++seq}`;
    await ql.insert(object, { id, name: id, owner_id: owner, created_by: owner }, SYS);
    return id;
  };
  const stored = async (object: string, id: string) =>
    (await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { name?: string } | null;
  const write = (verb: 'update' | 'delete', object: string, id: string, context: unknown) =>
    outcomeOf(
      verb === 'update'
        ? ql.update(object, { name: 'should not land' }, { where: { id }, context } as never)
        : ql.delete(object, { where: { id }, context } as never),
    );

  for (const owd of OWDS) {
    const object = objectFor(owd);
    for (const verb of ['update', 'delete'] as const) {
      it(`${owd}, ${verb}: the writer's own row, another user's row and a missing id all get the read door's refusal`, async () => {
        const writer = member(WRITER, WRITER_SET.name);
        const own = await seed(object, WRITER);
        const others = await seed(object, OTHER);
        const missing = `rr1_missing_${++seq}`;

        const read = await outcomeOf(ql.findOne(object, { where: { id: own }, context: writer } as never));
        expect(read).toMatchObject({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });

        const answers: Array<[string, Outcome]> = [
          [own, await write(verb, object, own, writer)],
          [others, await write(verb, object, others, writer)],
          [missing, await write(verb, object, missing, writer)],
        ];
        for (const [id, got] of answers) {
          expect(withoutId(got, id), `${owd} ${verb} ${id}`).toEqual(withoutId(read, own));
        }
        // Refused means untouched.
        expect((await stored(object, own))?.name).toBe(own);
        expect((await stored(object, others))?.name).toBe(others);
      });
    }

    it(`${owd}: control — a writer holding the read capability still updates its own row`, async () => {
      const own = await seed(object, WRITER);
      expect(await write('update', object, own, member(WRITER, READER_SET.name))).toEqual({ kind: 'landed' });
      expect((await stored(object, own))?.name).toBe('should not land');
    });
  }
});
