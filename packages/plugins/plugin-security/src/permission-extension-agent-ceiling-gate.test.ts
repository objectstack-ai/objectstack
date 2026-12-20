// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3, ADR-0168 D3.3] An adjustment of an app's permission set that
 * leaves the set above the agent ceiling while an AI service account holds it
 * is refused at the `permission_extension` door, naming the accounts and the
 * items and pointing to `readScope: 'org'`
 * (`permission-extension-agent-ceiling-gate.ts`).
 *
 * The gate's arms run against doubles: a registry carrying the app's set, the
 * three assignment tables the holder read walks, and a hand-made security
 * catalog bound to the engine. The holder read and its fault arms are the
 * `permission` gate's own and are pinned in
 * `agent-held-permission-set-edit-gate.test.ts`; the doors reaching this gate
 * (draft save, active save, restore) are pinned over the real protocol in
 * `permission-extension-agent-ceiling-gate.doors.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { bindSecurityCatalogReader, type SecurityCatalogEntry, type SecurityCatalogReader } from '@objectstack/core';
import { resolveThrownHttpError } from '@objectstack/types';
import {
  composedAgentCeilingBreaches,
  permissionExtensionAgentCeilingGate,
  registerPermissionExtensionAgentCeilingGate,
} from './permission-extension-agent-ceiling-gate.js';

type Row = Record<string, unknown>;

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const SET = 'crm_sales_user';

const ACCOUNT = { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true };
const appSet = (extra: Row = {}): Row => ({
  name: SET, label: 'CRM sales user', _packageId: CRM, objects: { crm_account: { ...ACCOUNT } }, ...extra,
});

interface World {
  app?: Row | null;
  users?: Row[];
  grants?: Row[];
  assignments?: Row[];
  positions?: Array<{ name: string; permissionSets: string[] }>;
}

function makeEngine(world: World) {
  const tables: Record<string, Row[]> = {
    sys_user: world.users ?? [],
    sys_user_permission_set: world.grants ?? [],
    sys_user_position: world.assignments ?? [],
  };
  const app = world.app === undefined ? appSet() : world.app;
  const engine = {
    registry: {
      getPackageScopedItem: (type: string, name: string, packageId: string) =>
        type === 'permission' && name === SET && packageId === CRM && app ? app : undefined,
    },
    getSchema: (object: string) =>
      object === 'crm_account' ? { label: 'Account' } : object in tables ? { name: object } : undefined,
    find: vi.fn(async (object: string, query: any) => {
      expect(query.context?.isSystem).toBe(true);
      return (tables[object] ?? []).filter((r) =>
        Object.entries(query.where ?? {}).every(([k, v]) => {
          if (v !== null && typeof v === 'object') {
            if ('$in' in (v as any)) return (v as any).$in.includes(r[k]);
            if ('$gt' in (v as any)) return String(r[k] ?? '') > (v as any).$gt;
            throw new Error(`test double: unsupported WHERE at '${k}'`);
          }
          return r[k] === v;
        }));
    }),
  };
  const positionEntries: SecurityCatalogEntry[] = (world.positions ?? []).map((p) => ({
    type: 'position', name: p.name, definition: { name: p.name, permissionSets: p.permissionSets }, source: 'registry',
  }));
  const setEntry: SecurityCatalogEntry = {
    type: 'permission', name: SET, definition: appSet(), source: 'registry', packageId: CRM,
  };
  const catalog: SecurityCatalogReader = {
    async resolve(type, name, scope) {
      if (type === 'position') return positionEntries.find((p) => p.name === name);
      if (name !== SET) return undefined;
      return !scope?.packageId || scope.packageId === CRM ? setEntry : undefined;
    },
    async list(type) {
      return type === 'position' ? positionEntries : [setEntry];
    },
  };
  bindSecurityCatalogReader(engine, catalog);
  return engine;
}

const BOT = { id: 'usr_bot', name: 'Field Assistant', principal_kind: 'agent' };
const BOT2 = { id: 'usr_bot2', name: 'Ops Assistant', principal_kind: 'agent' };
const PERSON = { id: 'usr_ann', name: 'Ann', principal_kind: 'human' };
const BOT_GRANT = { id: 'g1', user_id: 'usr_bot', permission_set: SET, permission_set_package: CRM };

const extension = (cells: Row): Row => ({ extend: SET, package: CRM, basedOn: '4.0.0', ...cells });
const viewAll = extension({ objects: { crm_account: { viewAllRecords: true } } });
const orgWide = extension({ objects: { crm_account: { readScope: 'org' } } });

async function refusalOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the save to be refused');
}

describe('permission_extension agent-ceiling gate', () => {
  it('refuses View All added to an app set an AI account holds directly, naming the account and the item', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    const gate = permissionExtensionAgentCeilingGate(engine);
    const env = resolveThrownHttpError(
      await refusalOf(() => gate({ name: SET, body: viewAll, packageId: PAIR, userTextLocales: ['zh-CN'] })),
    );
    expect(env.status).toBe(400);
    expect(env.code).toBe('VALIDATION_FAILED');
    const fields = (env.details?.fields ?? []) as any[];
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({
      field: 'objects.crm_account.viewAllRecords',
      code: 'invalid_value',
      constraint: { principalKind: 'agent', accounts: ['usr_bot'], remedy: { readScope: 'org' } },
    });
    expect(env.message).toContain("Permission set 'crm_sales_user'");
    expect(env.message).toContain("'Field Assistant' (usr_bot) directly");
    expect(env.message).toContain("readScope to 'org'");
    expect(env.userMessage).toContain('Field Assistant');
    expect(env.userMessage).toContain('Account的查看全部');
  });

  it('refuses it for an AI account holding the app set through a position', async () => {
    const engine = makeEngine({
      users: [BOT2],
      positions: [{ name: 'crm_sales_rep', permissionSets: [SET] }],
      assignments: [{ id: 'a1', user_id: 'usr_bot2', position: 'crm_sales_rep' }],
    });
    const env = resolveThrownHttpError(
      await refusalOf(() => permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR })),
    );
    expect(env).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(env.message).toContain("'Ops Assistant' (usr_bot2) through position 'crm_sales_rep'");
    expect(env.userMessage).toContain('View All on Account');
  });

  it('refuses a set people and an AI account share, naming only the account, and says to split it', async () => {
    const engine = makeEngine({
      users: [BOT, PERSON],
      grants: [{ id: 'g0', user_id: 'usr_ann', permission_set: SET, permission_set_package: CRM }, BOT_GRANT],
    });
    const env = resolveThrownHttpError(
      await refusalOf(() => permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR })),
    );
    expect(((env.details?.fields ?? []) as any[])[0].constraint.accounts).toEqual(['usr_bot']);
    expect(env.message).not.toContain('usr_ann');
    expect(env.message).toContain('split it first');
  });

  it('saves the same extension when no AI account holds the set', async () => {
    const engine = makeEngine({
      users: [BOT, PERSON],
      grants: [{ id: 'g0', user_id: 'usr_ann', permission_set: SET, permission_set_package: CRM }],
    });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('saves a within-ceiling extension (readScope org) of an AI-held set, reading no holder', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: orgWide, packageId: PAIR }))
      .resolves.toBeUndefined();
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('judges the set as composed: a breaching cell the app ships is refused until the extension turns it off', async () => {
    const engine = makeEngine({
      app: appSet({ objects: { crm_account: { ...ACCOUNT, modifyAllRecords: true, viewAllRecords: true } } }),
      users: [BOT],
      grants: [BOT_GRANT],
    });
    const gate = permissionExtensionAgentCeilingGate(engine);
    const unrelated = extension({ objects: { crm_account: { allowExport: false } } });
    const env = resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: unrelated, packageId: PAIR })));
    expect(((env.details?.fields ?? []) as any[]).map((f) => f.field)).toEqual([
      'objects.crm_account.viewAllRecords',
      'objects.crm_account.modifyAllRecords',
    ]);
    const turnedOff = extension({ objects: { crm_account: { viewAllRecords: false, modifyAllRecords: false, readScope: 'org' } } });
    await expect(gate({ name: SET, body: turnedOff, packageId: PAIR })).resolves.toBeUndefined();
  });

  it('refuses a system permission the extension adds, and admits removing the app\'s', async () => {
    const engine = makeEngine({ app: appSet({ systemPermissions: ['setup.access'] }), users: [BOT], grants: [BOT_GRANT] });
    const gate = permissionExtensionAgentCeilingGate(engine);
    const added = extension({ systemPermissions: { add: ['manage_users'] } });
    expect(((resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: added, packageId: PAIR }))).details?.fields ?? []) as any[])
      .map((f) => f.field)).toEqual(['systemPermissions']);
    const removed = extension({ systemPermissions: { remove: ['setup.access'] } });
    await expect(gate({ name: SET, body: removed, packageId: PAIR })).resolves.toBeUndefined();
  });

  it('counts only grants of the app\'s set: a grant of another package\'s same-name set does not hold it', async () => {
    const engine = makeEngine({
      users: [BOT],
      grants: [{ id: 'g1', user_id: 'usr_bot', permission_set: SET, permission_set_package: 'com.example.other' }],
    });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('proceeds, at warn, when the holders cannot be read and none read is an AI account: the clamp still holds', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    engine.find.mockImplementation(async () => { throw new Error('driver down'); });
    const warn = vi.fn();
    await expect(permissionExtensionAgentCeilingGate(engine, { warn })({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain('NOT checked');
  });

  // ── what the item judges own: the gate passes over it ───────────────────

  it.each([
    ['a write bound to no package', viewAll, undefined],
    ['a write bound to a package that is not a pair', viewAll, CRM],
    ['a body naming another set', { ...viewAll, extend: 'other_set' }, PAIR],
    ['a body naming another app', { ...viewAll, package: 'com.example.other' }, PAIR],
    ['a body the schema refuses', extension({ objects: { crm_account: { viewEverything: true } } }), PAIR],
    ['a body whose composition contradicts itself', extension({ objects: { crm_account: { viewAllRecords: true, readScope: 'org' } } }), PAIR],
  ] as const)('passes over %s, reading no holder', async (_what, body, packageId) => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body, packageId })).resolves.toBeUndefined();
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('passes over an extension of a set the app does not ship', async () => {
    const engine = makeEngine({ app: null, users: [BOT], grants: [BOT_GRANT] });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('peels the envelope a read stamps before judging', () => {
    const asRead = { ...viewAll, name: SET, _packageId: PAIR, _provenance: 'package', _lock: 'none' };
    expect(composedAgentCeilingBreaches(makeEngine({}).registry, SET, asRead, PAIR)).toEqual({
      base: CRM, breaches: ['objects.crm_account.viewAllRecords'],
    });
  });
});

describe('registerPermissionExtensionAgentCeilingGate', () => {
  it('registers one gate, on permission_extension, that refuses through the seam', async () => {
    const gates = new Map<string, (ctx: any) => Promise<void>>();
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    expect(registerPermissionExtensionAgentCeilingGate({ registerAuthoringGate: (t: string, g: any) => gates.set(t, g) }, engine)).toBe(true);
    expect([...gates.keys()]).toEqual(['permission_extension']);
    const env = resolveThrownHttpError(await refusalOf(() =>
      gates.get('permission_extension')!({ type: 'permission_extension', name: SET, body: viewAll, packageId: PAIR, state: 'draft' })));
    expect(env).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });

  it('answers false on a protocol without the seam', () => {
    expect(registerPermissionExtensionAgentCeilingGate({}, makeEngine({}))).toBe(false);
  });
});
