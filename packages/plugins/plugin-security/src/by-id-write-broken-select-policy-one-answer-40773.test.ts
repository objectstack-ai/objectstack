// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40773] A by-id write whose caller's SELECT policy the driver will not
 * compile gets one answer for every id it addresses — the caller's own row,
 * another user's row and an id naming none — on every OWD: the record-level
 * 403 (`record_access_denied`), which step 2.7 already gave another user's row
 * and a missing id.
 *
 * The broken policy: a `select` policy aiming `!=` at a JSON-stored `tags`
 * column, which driver-sql refuses (`INVALID_FILTER` / 400), so the caller's
 * own read of any row answers that 400. Before this file, step 2.7's answer
 * followed the row's sharing verdict: the writer's own row (sharing `allow`,
 * the platform floor dropped, no write-class filter left) took the
 * no-write-filter branch, whose read question rethrew the read's 400; another
 * user's row and a missing id (the floor kept, the write-class re-read
 * refused) met the record-level 403. Measured before the fix:
 *
 * | OWD | verb | own row | another's row | missing id |
 * |---|---|---|---|---|
 * | private | update | 400 | 403 | 403 |
 * | private | delete | 400 | 403 | 403 |
 * | public_read | update | 400 | 403 | 403 |
 * | public_read | delete | 400 | 403 | 403 |
 * | public_read_write | update | 403 | 403 | 403 |
 * | public_read_write | delete | 400 | 403 | 403 |
 *
 * Why the 403 and not the read's 400: the 403 is what step 2.7's other branch
 * has answered for this class since #39225 ("any other refusal of the re-read
 * keeps the record-level 403"), and what the existing broken-policy pins hold
 * the by-id write at (`explain-json-column-refusal.test.ts`,
 * `rls-check-cross-class-field-refused.test.ts` and their siblings). Only a
 * read door 403 (#39225: the read grant withheld, a read capability missing)
 * is the caller's answer for every id; this file pins that the no-write-filter
 * branch adopts no other refusal either.
 *
 * [#47118] An id no record can have is not such an id: it gets the 400 that a
 * read of it gets, with and without the broken policy.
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

const ORG = 'org_bp1';
/** The writer: holds CRUD on every object, under a select policy that does not compile. */
const WRITER = 'usr_bp1_writer';
/** Owns and created the "another user's row". */
const OTHER = 'usr_bp1_other';

const OWDS = ['private', 'public_read', 'public_read_write'] as const;
const objectFor = (owd: (typeof OWDS)[number]) => `qa_bp1_${owd}`;
const OBJECTS = OWDS.map(objectFor);

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const WRITER_SET = PermissionSetSchema.parse({
  name: 'qa_bp1_writer',
  objects: Object.fromEntries(OBJECTS.map((o) => [o, { ...CRUD }])),
  // `!=` on a JSON-stored column: driver-sql refuses it, so every read under
  // this set answers INVALID_FILTER / 400.
  rowLevelSecurity: OBJECTS.map((o) => ({ name: `${o}_tag_guard`, object: o, operation: 'select', using: "record.tags != 'x'" })),
});
/** The control: the same grants, no policy. */
const PLAIN_SET = PermissionSetSchema.parse({
  name: 'qa_bp1_plain',
  objects: Object.fromEntries(OBJECTS.map((o) => [o, { ...CRUD }])),
});

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const SYS = { context: SYSTEM } as never;
const member = (userId: string, set: string) => ({ userId, tenantId: ORG, positions: ['org_member'], permissions: [set] });

/** The record-level refusal's first sentence (`record_access_denied`), which the read door's 403 does not carry. */
const RECORD_LEVEL = 'You do not have access to this record.';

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

/** [#47118] An id no record can have: the driver below refuses it as one over a uuid key does. */
const MALFORMED = 'bp1 no key';
/** Set to fail the one read that asks that id by itself, as the platform. */
let store: 'up' | 'down' = 'up';

class UuidKeyedDriver extends SqlDriver {
  override async findOne(...[object, query, options]: Parameters<SqlDriver['findOne']>): ReturnType<SqlDriver['findOne']> {
    const where = JSON.stringify(query.where ?? null);
    if (where.includes(JSON.stringify(MALFORMED))) {
      if (store === 'down' && where === JSON.stringify({ id: MALFORMED })) throw new Error('the store is down');
      throw Object.assign(new Error('"id" is compared with a value that is not a uuid.'), { code: 'INVALID_FILTER', status: 400 });
    }
    return super.findOne(object, query, options);
  }
}

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new UuidKeyedDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function fixturePlugin(): Plugin {
  return {
    name: 'test.bp1.fixture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.by-id-write-broken-select-policy-one-answer',
        namespace: 'qa_bp1',
        version: '1.0.0',
        type: 'plugin',
        name: 'an object on every OWD with a JSON-stored column',
        objects: [
          SysUser, SysMember, SysOrganization,
          ...OWDS.map((owd) => ({
            name: objectFor(owd),
            label: `Tagged ${owd}`,
            sharingModel: owd,
            fields: { name: { type: 'text', label: 'Name' }, tags: { type: 'tags', label: 'Tags' } },
          })),
        ],
      });
    },
  };
}

describe('[#40773] a by-id write under a select policy that does not compile gets one answer for every id, on every OWD', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let seq = 0;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(fixturePlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, WRITER_SET, PLAIN_SET],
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
    const id = `bp1_${++seq}`;
    await ql.insert(object, { id, name: id, tags: ['y'], owner_id: owner, created_by: owner }, SYS);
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
      it(`${owd}, ${verb}: the writer's own row, another user's row and a missing id all get the record-level 403`, async () => {
        const writer = member(WRITER, WRITER_SET.name);
        const own = await seed(object, WRITER);
        const others = await seed(object, OTHER);
        const missing = `bp1_missing_${++seq}`;

        // The premise: the writer's read does not compile.
        const read = await outcomeOf(ql.findOne(object, { where: { id: own }, context: writer } as never));
        expect(read).toMatchObject({ kind: 'refused', code: 'INVALID_FILTER', status: 400 });

        const answers: Array<[string, Outcome]> = [
          [own, await write(verb, object, own, writer)],
          [others, await write(verb, object, others, writer)],
          [missing, await write(verb, object, missing, writer)],
        ];
        for (const [id, got] of answers) {
          expect(got, `${owd} ${verb} ${id}`).toMatchObject({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
          expect(got.kind === 'refused' && got.message?.startsWith(RECORD_LEVEL), `${owd} ${verb} ${id}: ${JSON.stringify(got)}`).toBe(true);
          expect(withoutId(got, id), `${owd} ${verb} ${id}`).toEqual(withoutId(answers[0][1], own));
        }
        // Refused means untouched.
        expect((await stored(object, own))?.name).toBe(own);
        expect((await stored(object, others))?.name).toBe(others);
      });
    }

    it(`[#47118] ${owd}: an id no record can have is answered the read door's 400, and a fault while asking is no answer about it`, async () => {
      for (const set of [PLAIN_SET, WRITER_SET]) {
        for (const verb of ['update', 'delete'] as const) {
          const writer = member(WRITER, set.name);
          expect(await write(verb, object, MALFORMED, writer), `${set.name} ${verb}`).toEqual({
            kind: 'refused', code: 'INVALID_FILTER', status: 400, message: '"id" is compared with a value that is not a uuid.',
          });
          store = 'down';
          try {
            const got = await write(verb, object, MALFORMED, writer);
            expect(got.kind, `${set.name} ${verb}`).toBe('refused');
            expect(got.kind === 'refused' && (got.status ?? 500), `${set.name} ${verb}: ${JSON.stringify(got)}`).toBeGreaterThanOrEqual(500);
          } finally {
            store = 'up';
          }
        }
      }
    });

    it(`${owd}: control — the same writer without the broken policy still updates its own row`, async () => {
      const own = await seed(object, WRITER);
      expect(await write('update', object, own, member(WRITER, PLAIN_SET.name))).toEqual({ kind: 'landed' });
      expect((await stored(object, own))?.name).toBe('should not land');
    });
  }
});
