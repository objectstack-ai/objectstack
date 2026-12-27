/**
 * The sign-in adapter names the sort column as the object declares it.
 *
 * better-auth's `createAdapterFactory` maps the names a caller puts in `where`,
 * `data` and `select` to the object's declared columns before this adapter
 * runs, and hands the adapter the model name already mapped. It does NOT map
 * the sort name: `findMany`'s `sortBy.field` arrives as the vendor's own field
 * key — e.g. `createdAt`, which the object declares as `created_at`. The
 * adapter must name that column itself, through the factory's `getFieldName`,
 * so the engine is asked to order by a column the object holds.
 *
 * These are real `ObjectQL` engines over `:memory:` SQL, driven through the
 * PRODUCTION better-auth config (the `modelName` / `fields` maps of
 * `auth-schema-config`) — the shape where the model name is mapped and the
 * adapter's own bridge no longer fires, so the sort name is the one seam the
 * adapter must name. The engine refuses an order-by that is not a declared
 * field, before it runs, so a sort left unnamed does not merely mis-order: the
 * read is refused and the flow that issued it (verification consume,
 * two-factor, password reset) answers 500.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createObjectQLAdapterFactory } from './objectql-adapter.js';
import { authIdentityObjects } from './manifest.js';
import {
  AUTH_USER_CONFIG,
  AUTH_SESSION_CONFIG,
  AUTH_ACCOUNT_CONFIG,
  AUTH_VERIFICATION_CONFIG,
} from './auth-schema-config.js';

const SYSTEM = { context: { isSystem: true } } as const;

// The better-auth config the production AuthManager hands the factory: the
// model-name and field-name maps that make the factory pass this adapter the
// mapped model name and leave only the sort name for the adapter to name.
const PRODUCTION_SCHEMA = {
  user: AUTH_USER_CONFIG,
  session: AUTH_SESSION_CONFIG,
  account: AUTH_ACCOUNT_CONFIG,
  verification: AUTH_VERIFICATION_CONFIG,
} as const;

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    const engine = engines.pop();
    try { await (engine as unknown as { destroy?: () => Promise<void> })?.destroy?.(); } catch { /* noop */ }
  }
});

async function productionAdapter() {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  // The adapter under its production better-auth config, over a real ObjectQL
  // engine: the factory maps the model name, so the adapter receives
  // `sys_verification` and must name the sort column itself, and the engine
  // refuses the order-by if it is not a declared field.
  const adapter: any = (createObjectQLAdapterFactory(engine as never) as any)(PRODUCTION_SCHEMA);
  return { engine, adapter };
}

describe('the sign-in adapter names the sort column as the object declares it', () => {
  it('reads the newest of two rows when the vendor sorts verification by its createdAt key', async () => {
    const { engine, adapter } = await productionAdapter();
    // Two rows sharing an identifier — the shape the verification consume path
    // reads to take the latest. The engine declares `created_at`; the vendor
    // sorts by `createdAt`.
    await engine.insert('sys_verification', {
      id: 'ver_old', identifier: 'otp:alice', value: 'OLD',
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      expires_at: new Date('2027-01-01T00:00:00.000Z'),
    }, SYSTEM);
    await engine.insert('sys_verification', {
      id: 'ver_new', identifier: 'otp:alice', value: 'NEW',
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      expires_at: new Date('2027-06-01T00:00:00.000Z'),
    }, SYSTEM);

    const rows = await adapter.findMany({
      model: 'verification',
      where: [{ field: 'identifier', value: 'otp:alice', operator: 'eq', connector: 'AND' }],
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe('NEW');
  });

  it('orders ascending and descending by the vendor createdAt key', async () => {
    const { engine, adapter } = await productionAdapter();
    await engine.insert('sys_verification', {
      id: 'v1', identifier: 'i', value: 'A',
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      expires_at: new Date('2027-01-01T00:00:00.000Z'),
    }, SYSTEM);
    await engine.insert('sys_verification', {
      id: 'v2', identifier: 'i', value: 'B',
      created_at: new Date('2026-02-01T00:00:00.000Z'),
      expires_at: new Date('2027-02-01T00:00:00.000Z'),
    }, SYSTEM);

    const desc = await adapter.findMany({
      model: 'verification', where: [], sortBy: { field: 'createdAt', direction: 'desc' }, limit: 100,
    });
    const asc = await adapter.findMany({
      model: 'verification', where: [], sortBy: { field: 'createdAt', direction: 'asc' }, limit: 100,
    });

    expect(desc.map((r: any) => r.value)).toEqual(['B', 'A']);
    expect(asc.map((r: any) => r.value)).toEqual(['A', 'B']);
  });

  // Every (model, vendor field key) better-auth sorts an auth object by: the
  // verification consume path sorts verification by `createdAt`; the admin
  // list-users route sorts users by `createdAt`, `name` or `email`. The engine
  // refuses an undeclared order-by before it runs, so each must name a declared
  // column — no read refused — even against an empty table.
  const VENDOR_SORTS: ReadonlyArray<{ model: string; field: string }> = [
    { model: 'verification', field: 'createdAt' },
    { model: 'user', field: 'createdAt' },
    { model: 'user', field: 'name' },
    { model: 'user', field: 'email' },
  ];

  it('names a declared column for every field the vendor sorts an auth object by', async () => {
    const { adapter } = await productionAdapter();
    for (const { model, field } of VENDOR_SORTS) {
      // Would be refused by the engine (INVALID_FIELD / INVALID_SORT) if the
      // sort name reached it unnamed.
      const rows = await adapter.findMany({
        model, where: [], sortBy: { field, direction: 'asc' }, limit: 100,
      });
      expect(Array.isArray(rows)).toBe(true);
    }
  });
});
