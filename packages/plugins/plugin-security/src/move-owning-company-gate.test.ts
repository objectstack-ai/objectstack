// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] Who may move a record to another company: a holder of the
 * transfer grant on the object, the one a change of `owner_id` asks for. Driven
 * through the registered authorization middleware (step 3.5). The value itself,
 * and what happens to an update that does not ask, are the engine's
 * (`packages/objectql/src/engine-move-owning-company.test.ts`).
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { MOVE_OWNING_COMPANY } from '@objectstack/core';
import type { PermissionSet } from '@objectstack/spec/security';
import { renderOperationMessage } from '@objectstack/spec/system';
import { SecurityPlugin } from './security-plugin.js';

const set = (name: string, bits: Record<string, boolean>): PermissionSet =>
  ({ name, label: name, objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, ...bits } } }) as any;
const member = set('member_default', {});
const transfer = set('can_transfer', { allowTransfer: true });
const modifyAll = set('can_modify_all', { modifyAllRecords: true });

const ROW = { id: 'a1', owner_id: 'u9', owning_company_id: 'east', organization_id: 'org-1' };

async function boot(sets: PermissionSet[], { fieldsKnown = true } = {}) {
  const names = ['id', 'organization_id', 'owner_id', 'owning_company_id', 'name'];
  const schema: any = { name: 'account', ...(fieldsKnown ? { fields: Object.fromEntries(names.map((f) => [f, { name: f }])) } : {}) };
  let middleware: any;
  const services: Record<string, any> = {
    manifest: { register: vi.fn() },
    objectql: {
      registerMiddleware: (mw: any) => { middleware ??= mw; },
      getSchema: () => schema,
      findOne: vi.fn(async (object: string, query: any) => {
        assertEngineFindOnePredicate(object, query as EngineFindOneQueryInput);
        return { ...ROW };
      }),
      // Everybody is a member of the one organization: a delegation is honoured only for one.
      find: vi.fn(async (object: string) => (object === 'sys_member'
        ? [{ id: 'm1', user_id: 'u2', organization_id: 'org-1', role: 'member' }] : []) as Record<string, unknown>[]),
    },
    metadata: { get: async () => schema, list: async () => sets },
    sharing: { checkEdit: vi.fn(async () => 'allow'), checkDelete: vi.fn(async () => 'abstain') },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  /** Run one by-id update of the record; answers whether it reached the engine. */
  return async (data: Record<string, unknown>, context: Record<string, unknown> = {}, asks = true): Promise<'reached'> => {
    const opCtx: any = {
      object: 'account', operation: 'update', data,
      options: { where: { id: 'a1' }, ...(asks ? { [MOVE_OWNING_COMPANY]: true } : {}) },
      context: { userId: 'u1', tenantId: 'org-1', positions: [], permissions: [], ...context },
    };
    let reached = false;
    await middleware(opCtx, async () => {
      reached = true;
      const seam = opCtx.postHookWriteImageCheck;
      if (seam) { seam.honoured = true; await seam.evaluate([]); }
    });
    if (!reached) throw new Error('the middleware neither refused nor went on');
    return 'reached';
  };
}

const MOVE = { owning_company_id: 'south' };
const REFUSED = /'owning_company_id' on 'account' .*requires the transfer grant/;

describe('[#44086] moving a record to another company asks for the transfer grant', () => {
  it('is refused to a person who may edit the record and holds no transfer grant', async () => {
    const update = await boot([member]);
    const error: any = await update(MOVE).then(() => undefined, (e) => e);
    expect(error).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(error.message).toMatch(REFUSED);
  });

  it("carries the person's own sentence, in their language, and names no grant in it", async () => {
    const update = await boot([member]);
    for (const [locale, said] of [['en', /another company/], ['zh-CN', /其他公司/]] as const) {
      const error: any = await update(MOVE, { locale }).then(() => undefined, (e) => e);
      expect(error.userMessage).toMatch(said);
      expect(error.userMessage).toBe(renderOperationMessage({ messageKey: 'record_company_change_denied' }, { locale }));
      expect(error.userMessage).not.toMatch(/allowTransfer|owning_company_id/);
    }
  });

  it.each([['allowTransfer', transfer, 'can_transfer'], ['modifyAllRecords', modifyAll, 'can_modify_all']])(
    'is admitted under %s', async (_bit, granted, name) => {
      const update = await boot([member, granted]);
      expect(await update(MOVE, { permissions: [name] })).toBe('reached');
    });

  it('is refused under a delegation where one of the two holds no grant', async () => {
    const update = await boot([member, transfer]);
    const delegated = { permissions: ['can_transfer'], onBehalfOf: { userId: 'u2' } };
    expect(await update({ name: 'renamed' }, delegated), 'the edit itself is allowed to both').toBe('reached');
    await expect(update(MOVE, delegated)).rejects.toThrow(REFUSED);
  });

  it('is refused to a guest whatever the guest is granted', async () => {
    const update = await boot([member, transfer]);
    await expect(update(MOVE, { userId: undefined, principalKind: 'guest', permissions: ['can_transfer'] }))
      .rejects.toThrow(/anonymous caller/);
  });

  it('is asked for also where the fields of the object are not known yet', async () => {
    const update = await boot([member, transfer], { fieldsKnown: false });
    expect(await update({ name: 'renamed' }), 'the edit itself is not refused').toBe('reached');
    await expect(update(MOVE)).rejects.toThrow(REFUSED);
    expect(await update(MOVE, { permissions: ['can_transfer'] })).toBe('reached');
  });

  it('an update that does not ask, or that asks and names no company, is an ordinary edit', async () => {
    const update = await boot([member]);
    // The engine takes the column out of this one.
    expect(await update({ name: 'renamed', ...MOVE }, {}, false)).toBe('reached');
    expect(await update({ name: 'renamed' })).toBe('reached');
  });
});
