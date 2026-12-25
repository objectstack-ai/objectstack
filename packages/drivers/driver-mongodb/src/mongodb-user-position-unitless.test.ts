// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44073] `sys_user_position`'s key took its business unit in. This driver builds
// it NULL-distinct (#29278), so an assignment without a unit is constrained by it
// no longer; the collection also carries `uniq_sys_user_position_unitless`, one
// such assignment per `(user_id, position, organization_id)`: the key it replaced,
// so the widening arm reads it as that key's guard. See `RUNTIME_OWNED_UNIQUES` in
// `mongodb-schema.ts`; the SQL copy is metadata-protocol's
// `user-position-unitless-index.ts`.
//
// Two suites, as `mongodb-user-permission-set-packageless.test.ts` has them: the
// DDL and the widening arm against a recording fake `Db` (every lane), and the
// server's answer against a real mongod (opt-in, #5517).

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoDBDriver } from './mongodb-driver.js';
import { syncCollectionSchema } from './mongodb-schema.js';
import { createTestMongod } from './test-mongod.js';

const ASSIGNMENTS = 'sys_user_position';
const GUARD = 'uniq_sys_user_position_unitless';
const NON_NULL_TYPES = [
  'double', 'string', 'object', 'array', 'binData', 'objectId', 'bool', 'date',
  'regex', 'javascript', 'int', 'timestamp', 'long', 'decimal', 'minKey', 'maxKey',
];
const nonNull = (fields: string[]) => Object.fromEntries(fields.map((f) => [f, { $type: NON_NULL_TYPES }]));
const OLD_FIELDS = ['user_id', 'position', 'organization_id'];
const NEW_FIELDS = ['user_id', 'position', 'business_unit_id', 'organization_id'];
const OLD_UNIQUE = `idx_${OLD_FIELDS.join('_')}_unique`;
const NEW_UNIQUE = `idx_${NEW_FIELDS.join('_')}_unique`;

/** The assignment object as plugin-security declares it, reduced to what schema sync reads. */
const schemaWith = (fields: string[], name = ASSIGNMENTS) => ({
  name,
  fields: {
    user_id: { type: 'text', required: true },
    position: { type: 'text', required: true },
    business_unit_id: { type: 'text' },
    organization_id: { type: 'text' },
  },
  indexes: [{ fields, unique: 'global' as const }],
});

/** A recording `Db` holding the old unique exactly as an earlier release's sync built it. */
function upgradedDb(collection: string) {
  const live = new Map<string, Record<string, unknown>>([[OLD_UNIQUE, {
    name: OLD_UNIQUE, key: Object.fromEntries(OLD_FIELDS.map((f) => [f, 1])), unique: true, partialFilterExpression: nonNull(OLD_FIELDS),
  }]]);
  const ops: string[] = [];
  const db = {
    listCollections: () => ({ toArray: async () => [{ name: collection }] }),
    createCollection: async () => {},
    collection: () => ({
      createIndex: async (spec: Record<string, unknown>, options: Record<string, unknown>) => {
        const name = options.name as string;
        if (live.has(name)) return;
        ops.push(`create ${name}`);
        live.set(name, { ...options, key: spec });
      },
      indexes: async () => [...live.values()],
      dropIndex: async (name: string) => {
        ops.push(`drop ${name}`);
        live.delete(name);
      },
    }),
  } as unknown as Db;
  return { db, ops, live };
}

describe('the assignment index without a unit (recording Db, runs on every lane)', () => {
  it('is built on the old key over assignments whose unit is null or missing, then the old unique retires', async () => {
    const { db, ops, live } = upgradedDb(ASSIGNMENTS);
    await syncCollectionSchema(db, ASSIGNMENTS, schemaWith(NEW_FIELDS), { logger: { warn: vi.fn() } });

    expect(live.get(GUARD)).toEqual({
      name: GUARD,
      key: Object.fromEntries(OLD_FIELDS.map((f) => [f, 1])),
      unique: true,
      partialFilterExpression: { ...nonNull(OLD_FIELDS), business_unit_id: null },
    });
    expect([...live.keys()]).toContain(NEW_UNIQUE);
    expect(ops.at(-1)).toBe(`drop ${OLD_UNIQUE}`);
  });

  it('CONTROL: another collection of the same shape gets no such index and keeps its old unique', async () => {
    const { db, ops, live } = upgradedDb('lead');
    await syncCollectionSchema(db, 'lead', schemaWith(NEW_FIELDS, 'lead'), { logger: { warn: vi.fn() } });
    expect(live.has(GUARD)).toBe(false);
    expect(ops).not.toContain(`drop ${OLD_UNIQUE}`);
  });
});

const sharedMongod: MongoMemoryServer | undefined = await createTestMongod('MongoDB assignment without a unit');
afterAll(async () => {
  await sharedMongod?.stop();
});

describe.skipIf(!sharedMongod)('the assignment index without a unit — against a real mongod', () => {
  let driver: MongoDBDriver;

  beforeAll(async () => {
    driver = new MongoDBDriver({ url: sharedMongod!.getUri(), database: 'assignment_unitless' });
    await driver.connect();
    // The collection an earlier release synced, then this release's declaration.
    await driver.syncSchema(ASSIGNMENTS, schemaWith(OLD_FIELDS));
    await driver.syncSchema(ASSIGNMENTS, schemaWith(NEW_FIELDS));
  }, 90_000);
  afterAll(async () => {
    await driver?.disconnect();
  });

  it('admits one position in two units; refuses one unit twice and a second assignment without a unit', async () => {
    const collection = ((driver as any).db as Db).collection(ASSIGNMENTS);
    const land = (id: string, extra: Record<string, unknown>): Promise<'ok' | number> =>
      collection.insertOne({ id, user_id: 'u1', position: 'manager', organization_id: 'org_1', ...extra })
        .then(() => 'ok' as const, (error: any) => error?.code ?? -1);
    const answers: Array<'ok' | number> = [];
    for (const extra of [{}, { business_unit_id: null }, { business_unit_id: 'east' }, { business_unit_id: 'south' }, { business_unit_id: 'east' }]) {
      answers.push(await land(`a${answers.length}`, extra));
    }
    expect(answers).toEqual(['ok', 11000, 'ok', 'ok', 11000]);
  });
});
