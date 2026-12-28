// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46525] The row a write verdict judges is read once in an inbound request,
 * and never answers from before a change.
 *
 * Every line saved under one parent asks whether the caller may edit that
 * parent. These cases ask it twice in one request and change something between:
 * the second answer has to be the one a fresh read gives. The rig is the real
 * `SecurityPlugin` and the real `SharingService` over a real `ObjectQL` on
 * better-sqlite3; the question is asked the way a save asks it, by inserting a
 * `controlled_by_parent` line. A flow's steps ask it through the same door:
 * `packages/qa/dogfood/test/held-write-verdict-rows-46525.dogfood.test.ts`.
 */

import { AsyncResource } from 'node:async_hooks';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withRequestGrantRows } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, SysRecordShare, buildSharingMiddleware } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const ORG = 'org_hv';
const ACCOUNT = 'hv_account';
const LINE = 'hv_line';
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
/** Both callers read every account, so only the verdict on editing it can refuse a line. */
const SETS = [
  defaultPermissionSets.find((p) => p.name === 'member_default')!,
  PermissionSetSchema.parse({ name: 'hv_rep', objects: { [ACCOUNT]: { ...CRUD, viewAllRecords: true, allowTransfer: true }, [LINE]: CRUD } }),
];
const caller = (userId: string) => ({ context: { userId, tenantId: ORG, positions: ['org_member'], permissions: ['hv_rep', 'member_default'], posture: 'MEMBER' } });
const ANN = 'usr_ann';
const BOB = 'usr_bob';

/** Outside every request: what runs in it opens a request of its own. */
const elsewhere = new AsyncResource('another-request');
const request = <T>(fn: () => Promise<T>) => withRequestGrantRows(fn);

let engine: ObjectQL;
let sharing: SharingService;
let driver: any;
/** The verdict's reads of the account that reached the engine, by their columns. */
let asked: string[];
let onLine: ((name: string) => Promise<void>) | undefined;
let seq = 0;
let account: string;

beforeAll(async () => {
  engine = new ObjectQL();
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.held-verdict-rows', name: 'Held verdict rows', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysRecordShare, SysUser, SysOrganization, SysMember, SysUserPosition, SysUserPermissionSet,
      {
        name: ACCOUNT, label: 'Account', sharingModel: 'private', tenancy: { enabled: false },
        fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' }, owner_id: { name: 'owner_id', type: 'text' }, created_by: { name: 'created_by', type: 'text' } },
      },
      {
        name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', tenancy: { enabled: false },
        fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' }, account: { name: 'account', type: 'master_detail', reference: ACCOUNT, required: true }, created_by: { name: 'created_by', type: 'text' } },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await engine.insert('sys_user', [ANN, BOB].map((id) => ({ id, name: id, email: `${id}@hv.test` })), SYS);
  await engine.insert('sys_organization', [{ id: ORG, name: 'HV', slug: 'hv' }], SYS);

  let securityService: unknown;
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) => (type === 'permission' ? SETS.find((s) => s.name === name) ?? null : engine.getSchema(name) ?? null),
      list: async () => SETS,
    },
    get sharing() { return sharing; },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, svc: unknown) => { if (name === 'security') securityService = svc; },
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
  sharing = new SharingService({ engine: engine as never, securityService: () => securityService as never });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as never, { object: '*' });
  engine.registerHook('beforeInsert', async (hook: any) => { await onLine?.(hook.input?.data?.name); }, { object: LINE } as never);
  const find = engine.find.bind(engine);
  (engine as any).find = (object: string, query: any) => {
    // The verdict's own question: the system's, by id, for the owner.
    if (object === ACCOUNT && query?.context?.isSystem && query.fields?.includes('owner_id')) asked.push(query.fields.join(','));
    return find(object, query);
  };
});
afterAll(async () => { await engine?.destroy(); });

beforeEach(async () => {
  asked = [];
  onLine = undefined;
  account = `acc_${++seq}`;
  await engine.insert(ACCOUNT, [{ id: account, name: account, owner_id: ANN, created_by: BOB }], SYS);
  // The first question sets the write watch: a request older than it holds nothing.
  await request(() => save(ANN, 'first'));
  asked.length = 0;
});
afterEach(() => { vi.restoreAllMocks(); });

/** Save one line under the account as `user`: does the gate admit it? */
async function save(user: string, name = 'line', id = account): Promise<boolean> {
  try {
    await engine.insert(LINE, { name, account: id }, caller(user) as never);
    return true;
  } catch (err: any) {
    expect(err?.code, err?.message).toMatch(/PERMISSION_DENIED|VALIDATION_FAILED|RECORD_NOT_FOUND/);
    return false;
  }
}
const giveTo = (owner: string, options: unknown = SYS) => engine.update(ACCOUNT, { owner_id: owner }, { where: { id: account }, ...(options as object) } as never);

describe('[#46525] the account a line is saved under', () => {
  it('is read once in a request, and every time outside one', async () => {
    await request(async () => {
      for (let i = 0; i < 4; i++) expect(await save(ANN)).toBe(true);
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked).toHaveLength(new Set(asked).size);
    const once = asked.length;
    asked.length = 0;
    for (let i = 0; i < 2; i++) expect(await save(ANN)).toBe(true);
    expect(asked.length).toBeGreaterThanOrEqual(2 * once);
  });

  it('a new owner given in the same request decides the next line, for the old owner and for the new one', async () => {
    await request(async () => {
      expect([await save(ANN), await save(BOB)]).toEqual([true, false]);
      await giveTo(BOB);
      expect([await save(ANN), await save(BOB)]).toEqual([false, true]);
    });
  });

  it('a caller who gives the account away is refused the next line', async () => {
    await request(async () => {
      expect(await save(ANN)).toBe(true);
      await giveTo(BOB, caller(ANN));
      expect(await save(ANN)).toBe(false);
    });
  });

  it('a hook of the first line that gives the account away decides the second line', async () => {
    onLine = async (name) => { if (name === 'hands over') await giveTo(BOB); };
    await request(async () => {
      expect(await save(ANN, 'hands over')).toBe(true);
      expect(await save(ANN)).toBe(false);
    });
  });

  it('a write by another request of the process is seen', async () => {
    await request(async () => {
      expect(await save(ANN)).toBe(true);
      await elsewhere.runInAsyncScope(() => request(() => giveTo(BOB)));
      expect(await save(ANN)).toBe(false);
    });
  });

  it('another process is seen by the next request, and after 30 seconds by this one', async () => {
    await request(async () => {
      expect(await save(ANN)).toBe(true);
      await driver.update(ACCOUNT, account, { owner_id: BOB });
      expect(await save(ANN), 'the row of this request').toBe(true);
      const at = performance.now();
      vi.spyOn(performance, 'now').mockReturnValue(at + 30_001);
      expect(await save(ANN)).toBe(false);
    });
    await driver.update(ACCOUNT, account, { owner_id: ANN });
    expect(await request(() => save(ANN))).toBe(true);
  });

  it('two callers in one request each get their own answer from the one row', async () => {
    await request(async () => {
      expect([await save(BOB), await save(ANN), await save(BOB), await save(ANN)]).toEqual([false, true, false, true]);
    });
    expect(asked).toHaveLength(new Set(asked).size);
  });

  it('a system write between two of the caller\'s asks no verdict and changes none', async () => {
    await request(async () => {
      expect(await save(BOB)).toBe(false);
      await engine.insert(LINE, { name: 'system', account }, SYS);
      expect(await save(BOB)).toBe(false);
      expect(await save(ANN)).toBe(true);
    });
  });

  it('what the caller reads is never answered from the held row, nor the other way round', async () => {
    await request(async () => {
      expect(await save(ANN)).toBe(true);
      await driver.update(ACCOUNT, account, { owner_id: BOB, name: 'renamed' });
      const own = await engine.find(ACCOUNT, { where: { id: account }, ...caller(ANN) } as never);
      expect(own, 'the caller\'s read asks the database').toMatchObject([{ owner_id: BOB, name: 'renamed' }]);
      const [system] = await engine.find(ACCOUNT, { where: { id: account }, fields: ['id', 'owner_id'], limit: 1, ...(SYS as object) } as never);
      expect(system.owner_id, 'a system read of the same row does too').toBe(BOB);
    });
  });

  it('a deleted account admits no line, whichever object the delete named', async () => {
    await request(async () => {
      expect(await sharing.canEdit(ACCOUNT, account, caller(ANN).context as never)).toBe(true);
      await engine.delete(LINE, { where: { account }, multi: true, ...(SYS as object) } as never);
      asked.length = 0;
      expect(await sharing.canEdit(ACCOUNT, account, caller(ANN).context as never)).toBe(true);
      expect(asked, 'a delete of any object ends the hold: it can reach others').toHaveLength(1);
      await engine.delete(ACCOUNT, { where: { id: account }, ...(SYS as object) } as never);
      expect(await save(ANN)).toBe(false);
    });
  });
});

describe('[#46525] transactions', () => {
  const inUnit = (fn: () => Promise<void>) => engine.transaction(fn as never, { isSystem: true } as never);

  it('an owner given and rolled back is the old one afterwards', async () => {
    await request(async () => {
      expect(await save(BOB)).toBe(false);
      await expect(inUnit(async () => {
        await giveTo(BOB);
        expect(await sharing.canEdit(ACCOUNT, account, caller(BOB).context as never), 'inside').toBe(true);
        throw new Error('undo');
      })).rejects.toThrow('undo');
      expect([await save(BOB), await save(ANN)]).toEqual([false, true]);
    });
  });

  it('a row first read inside a unit is not served after it', async () => {
    const ask = () => sharing.canEdit(ACCOUNT, account, caller(ANN).context as never);
    await request(async () => {
      await inUnit(async () => { await ask(); await ask(); });
      expect(asked).toHaveLength(1);
      await ask();
      expect(asked).toHaveLength(2);
    });
  });
});
