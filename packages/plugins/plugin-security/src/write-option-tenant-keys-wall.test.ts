// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write's tenant options never reach past the caller's organization wall
 * (ADR-0095 D1) — `write-option-tenant-keys-wall.ts`.
 *
 * Real stack: a real `ObjectQL` engine over two SQL driver families, the real
 * `SecurityPlugin` middleware, the `isolated` posture unless a cell says
 * otherwise, and two organizations with a row each. The write's option bag is
 * set by a `before*` hook — after every middleware has run — so the judgement
 * pinned here is the one the engine asks where it builds the driver's options.
 *
 * Pinned:
 * - the refusals, `403 PERMISSION_DENIED` on the ADR-0112 envelope, with the
 *   tables unchanged: an insert, a by-id update, a predicate update, a by-id
 *   delete and a predicate delete whose options name an organization the
 *   caller's wall does not admit, or clear the scope; under `group` against
 *   the membership set;
 * - the controls: options inside the wall are admitted; a write that sets no
 *   option is unchanged; a platform operator on a posture-permitting object,
 *   a system context and the `single` posture are unaffected.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';

/** The caller's active organization. */
const OWN_ORG = 'org_a';
/** An organization the caller holds nothing in. */
const OTHER_ORG = 'org_b';
/** A second organization the caller belongs to, read under `group` only. */
const SISTER_ORG = 'org_c';

const FIELDS = {
  id: { name: 'id', type: 'text', primaryKey: true },
  name: { name: 'name', type: 'text' },
};

const OBJECTS = [
  // A public tenant object: Layer 0 walls every non-system caller on it.
  { name: 'qa_note', label: 'Note', fields: FIELDS },
  // A private object: its posture permits a platform operator to cross the wall.
  { name: 'qa_vault', label: 'Vault', access: { default: 'private' }, fields: FIELDS },
];

const MEMBER: PermissionSet = {
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
} as unknown as PermissionSet;

const PLATFORM_ADMIN: PermissionSet = {
  name: 'admin_full_access',
  label: 'Platform Administrator',
  objects: {
    '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true },
  },
  systemPermissions: ['manage_platform_settings', 'manage_metadata'],
} as unknown as PermissionSet;

const SYS_CTX = { isSystem: true, userId: 'usr_system', tenantId: OWN_ORG };
const MEMBER_CTX = { userId: 'usr_a', tenantId: OWN_ORG, positions: [], permissions: [], posture: 'MEMBER' };
const GROUP_CTX = { ...MEMBER_CTX, accessible_org_ids: [OWN_ORG, SISTER_ORG] };
const ADMIN_CTX = { userId: 'usr_admin', tenantId: OWN_ORG, positions: [], permissions: ['admin_full_access'], posture: 'PLATFORM_ADMIN' };

type Posture = 'isolated' | 'group' | 'single';
type Bag = Record<string, unknown>;

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

interface Booted {
  engine: ObjectQL;
  /** Set the option bag the `before*` hooks leave; `null` leaves it alone. */
  setHookOptions: (keys: Bag | null) => void;
  /** How many times a hook wrote the bag, so "the hook ran" is measured. */
  hookRuns: () => number;
  table: (name: string) => Promise<Array<Record<string, unknown>>>;
}

async function boot(makeDriver: () => unknown, posture: Posture = 'isolated'): Promise<Booted> {
  const engine = new ObjectQL();
  engine.registerDriver(makeDriver() as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.write-option-tenant-keys-wall',
    name: 'Write option tenant keys wall',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: OBJECTS,
  } as never);
  await engine.syncSchemas();
  engines.push(engine);

  let hookKeys: Bag | null = null;
  let runs = 0;
  const hook = (async (ctx: { input: { options?: Bag; data?: Bag } }) => {
    if (hookKeys === null) return;
    runs++;
    ctx.input.options = ctx.input.options ?? {};
    Object.assign(ctx.input.options, hookKeys);
    // Every cell judges the option alone: the row names no organization.
    if (ctx.input.data && typeof ctx.input.data === 'object') delete ctx.input.data.organization_id;
  }) as never;
  for (const object of ['qa_note', 'qa_vault']) {
    engine.on('beforeInsert', object, hook);
    engine.on('beforeUpdate', object, hook);
    engine.on('beforeDelete', object, hook);
  }

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER, PLATFORM_ADMIN].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER, PLATFORM_ADMIN],
    },
  };
  if (posture !== 'single') {
    services['org-scoping'] = { name: 'com.objectstack.org-scoping' };
    services.tenancy = { posture };
  }
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  for (const object of ['qa_note', 'qa_vault']) {
    await engine.insert(
      object,
      [
        { id: 'a1', name: 'own', organization_id: OWN_ORG },
        { id: 'b1', name: 'other', organization_id: OTHER_ORG },
      ],
      { context: SYS_CTX } as never,
    );
  }

  const table = async (name: string) => {
    const driver = (engine as unknown as { getDriver(o: string): { knex: unknown } }).getDriver(name);
    const knex = driver.knex as (t: string) => { select: (...c: string[]) => Promise<Array<Record<string, unknown>>> };
    const rows = await knex(name).select('id', 'name', 'organization_id');
    return [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  };

  return { engine, setHookOptions: (keys) => { hookKeys = keys; }, hookRuns: () => runs, table };
}

const DRIVERS: Array<[string, () => unknown]> = [
  ['driver-sql (better-sqlite3 :memory:)', () =>
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never)],
  ['driver-sqlite-wasm (:memory:)', () => new SqliteWasmDriver({ filename: ':memory:' } as never)],
];

interface Outcome { ok: boolean; value?: unknown; code?: string; status?: number; message?: string }

const attempt = async (run: () => Promise<unknown>): Promise<Outcome> => {
  try {
    return { ok: true, value: await run() };
  } catch (e) {
    const err = e as { code?: string; statusCode?: number; status?: number; message?: string };
    return { ok: false, code: err.code, status: err.statusCode ?? err.status, message: String(err.message ?? e) };
  }
};

/** The refusal, on the ADR-0112 envelope: never a narrowed success, never a bare throw. */
const expectRefused = (outcome: Outcome) => {
  expect(outcome.ok, `expected a refusal, got a completed write: ${JSON.stringify(outcome.value)}`).toBe(false);
  expect(outcome.code, 'ADR-0112 error code').toBe('PERMISSION_DENIED');
  expect(outcome.status, 'ADR-0112 HTTP status').toBe(403);
};

const expectAdmitted = (outcome: Outcome) =>
  expect(outcome.ok, `expected the write to be admitted: ${outcome.message}`).toBe(true);

const SEEDED = [
  { id: 'a1', name: 'own', organization_id: OWN_ORG },
  { id: 'b1', name: 'other', organization_id: OTHER_ORG },
];

const insert = (b: Booted, data: Bag, context: object = MEMBER_CTX, object = 'qa_note') =>
  b.engine.insert(object, data as never, { context } as never);
const updateById = (b: Booted, id: string, context: object = MEMBER_CTX) =>
  b.engine.update('qa_note', { id, name: 'changed' } as never, { context } as never);
const updateWhere = (b: Booted, context: object = MEMBER_CTX) =>
  b.engine.update('qa_note', { name: 'changed' } as never, { where: { name: { $ne: 'none' } }, multi: true, context } as never);
const deleteById = (b: Booted, id: string, context: object = MEMBER_CTX) =>
  b.engine.delete('qa_note', { where: { id }, context } as never);
const deleteWhere = (b: Booted, context: object = MEMBER_CTX) =>
  b.engine.delete('qa_note', { where: { name: { $ne: 'none' } }, multi: true, context } as never);

for (const [driverName, makeDriver] of DRIVERS) {
  describe(`a write's tenant options never reach past the caller's organization wall — ${driverName}`, () => {
    it('insert: options naming an organization outside the wall are refused, and no row is stored', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect(b.hookRuns(), 'the hook ran and set the option').toBe(1);
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('insert: options outside the wall are refused when the payload named the caller’s own organization too', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new', organization_id: OWN_ORG })));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('insert: options that clear the scope are refused', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: null });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('by-id update: options naming an organization outside the wall are refused, not answered with an empty success', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => updateById(b, 'a1')));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('predicate update: options naming an organization outside the wall, or clearing the scope, are refused', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantIds: [OTHER_ORG] });
      expectRefused(await attempt(() => updateWhere(b)));
      b.setHookOptions({ tenantId: null });
      expectRefused(await attempt(() => updateWhere(b)));

      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('by-id delete: options naming an organization outside the wall are refused, and the row stays', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => deleteById(b, 'a1')));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('predicate delete: options naming an organization outside the wall, or clearing the scope, are refused', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });
      expectRefused(await attempt(() => deleteWhere(b)));
      b.setHookOptions({ tenantId: null });
      expectRefused(await attempt(() => deleteWhere(b)));

      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('`group` posture: options naming an organization outside the membership set are refused; a member organization is admitted', async () => {
      const b = await boot(makeDriver, 'group');
      b.setHookOptions({ tenantId: OTHER_ORG });
      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' }, GROUP_CTX)));
      expect(await b.table('qa_note')).toEqual(SEEDED);

      b.setHookOptions({ tenantId: SISTER_ORG });
      expectAdmitted(await attempt(() => insert(b, { id: 'n2', name: 'sister' }, GROUP_CTX)));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n2', name: 'sister', organization_id: SISTER_ORG });
    });
  });

  describe(`a write's tenant options never reach past the caller's organization wall: controls — ${driverName}`, () => {
    it('options inside the wall are admitted on every write', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OWN_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expectAdmitted(await attempt(() => updateById(b, 'a1')));
      expectAdmitted(await attempt(() => updateWhere(b)));
      expect(await b.table('qa_note')).toEqual([
        { id: 'a1', name: 'changed', organization_id: OWN_ORG },
        { id: 'b1', name: 'other', organization_id: OTHER_ORG },
        { id: 'n1', name: 'changed', organization_id: OWN_ORG },
      ]);
      expectAdmitted(await attempt(() => deleteById(b, 'n1')));
      expectAdmitted(await attempt(() => deleteWhere(b)));
      expect(await b.table('qa_note')).toEqual([{ id: 'b1', name: 'other', organization_id: OTHER_ORG }]);
    });

    it('a write that sets no tenant option lands in the caller’s organization, as before', async () => {
      const b = await boot(makeDriver);

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OWN_ORG });
    });

    it('a platform operator on a posture-permitting object is unaffected', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' }, ADMIN_CTX, 'qa_vault')));
      expect((await b.table('qa_vault'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OTHER_ORG });
    });

    it('a system context is unaffected', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' }, SYS_CTX)));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OTHER_ORG });
    });

    it('the `single` posture is unaffected: no wall between organizations', async () => {
      const b = await boot(makeDriver, 'single');
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OTHER_ORG });
    });
  });
}
