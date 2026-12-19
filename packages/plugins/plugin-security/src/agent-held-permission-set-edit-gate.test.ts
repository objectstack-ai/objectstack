// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3] A save above the agent ceiling of a permission set an AI
 * service account holds is refused at the metadata door, naming the accounts
 * and the breaching items and pointing to `readScope: 'org'`
 * (`agent-held-permission-set-edit-gate.ts`).
 *
 * The gate runs against an in-memory engine (the three assignment tables it
 * reads) and a hand-made security catalog bound to it, the reader every
 * grant refusal asks. Refusals assert the ADR-0112 envelope as every HTTP
 * door resolves it (`resolveThrownHttpError`: status, code, `fields[]`), the
 * named accounts and items, and the localized `userMessage`. The read-time
 * clamp is pinned on its own in `agent-ceiling-clamp.test.ts` and is not
 * touched by this gate.
 */

import { describe, it, expect, vi } from 'vitest';
import { bindSecurityCatalogReader, type SecurityCatalogEntry, type SecurityCatalogReader } from '@objectstack/core';
import { resolveThrownHttpError } from '@objectstack/types';
import {
  agentHeldPermissionSetEditGate,
  registerPermissionSetSaveGates,
} from './agent-held-permission-set-edit-gate.js';

type Row = Record<string, unknown>;

const SET = 'field_ops';
const OTHER_PKG = 'com.acme.other';

interface World {
  users?: Row[];
  grants?: Row[];
  assignments?: Row[];
  /** Positions in the catalog, each with the sets it grants. */
  positions?: Array<{ name: string; permissionSets: string[] }>;
  /** Permission sets in the catalog: (package or environment) → name. */
  sets?: Array<{ name: string; packageId?: string }>;
  findThrows?: boolean;
}

/** The double's WHERE: a scalar equality or `$in`, and nothing else — any other operator is refused, never guessed. */
const matches = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v !== null && typeof v === 'object') {
      const ops = Object.keys(v);
      if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((v as any).$in)) {
        throw new Error(`test double: unsupported WHERE operator at '${k}': ${JSON.stringify(v)}`);
      }
      return (v as any).$in.includes(row[k]);
    }
    return row[k] === v;
  });

function makeEngine(world: World) {
  const tables: Record<string, Row[]> = {
    sys_user: world.users ?? [],
    sys_user_permission_set: world.grants ?? [],
    sys_user_position: world.assignments ?? [],
  };
  const engine = {
    registry: {},
    getSchema: (object: string) =>
      object === 'account' ? { label: 'Account' } : object in tables ? { name: object } : undefined,
    find: vi.fn(async (object: string, query: any) => {
      if (world.findThrows) throw new Error('driver down');
      expect(query.context?.isSystem).toBe(true);
      return (tables[object] ?? []).filter((r) => matches(r, query.where ?? {}));
    }),
  };
  const positionEntries: SecurityCatalogEntry[] = (world.positions ?? []).map((p) => ({
    type: 'position', name: p.name, definition: { name: p.name, permissionSets: p.permissionSets }, source: 'registry',
  }));
  const setEntries: SecurityCatalogEntry[] = (world.sets ?? [{ name: SET }]).map((s) => ({
    type: 'permission', name: s.name, definition: { name: s.name, _packageId: s.packageId }, source: 'registry',
    ...(s.packageId ? { packageId: s.packageId } : {}),
  }));
  const catalog: SecurityCatalogReader = {
    async resolve(type, name, scope) {
      if (type === 'position') return positionEntries.find((p) => p.name === name);
      const holders = setEntries.filter((s) => s.name === name);
      if (scope?.packageId) return holders.find((s) => s.packageId === scope.packageId);
      return holders.find((s) => s.packageId === undefined) ?? (holders.length === 1 ? holders[0] : undefined);
    },
    async list(type) {
      return type === 'position' ? positionEntries : setEntries;
    },
  };
  bindSecurityCatalogReader(engine, catalog);
  return engine;
}

const BOT = { id: 'usr_bot', name: 'Field Assistant', principal_kind: 'agent' };
const BOT2 = { id: 'usr_bot2', name: 'Ops Assistant', principal_kind: 'agent' };
const PERSON = { id: 'usr_ann', name: 'Ann', principal_kind: 'human' };

const breaching = { name: SET, label: 'Field Ops', objects: { account: { allowRead: true, viewAllRecords: true } } };
const withinCeiling = { name: SET, label: 'Field Ops', objects: { account: { allowRead: true, readScope: 'org' } } };

async function refusalOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the save to be refused');
}

describe('agent-held permission-set edit gate', () => {
  it('refuses a breaching save of a set an AI account holds directly, naming the account and the item', async () => {
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }] });
    const gate = agentHeldPermissionSetEditGate(engine);
    const error = await refusalOf(() => gate({ name: SET, body: breaching, userTextLocales: ['zh-CN'] }));
    const env = resolveThrownHttpError(error);
    expect(env.status).toBe(400);
    expect(env.code).toBe('VALIDATION_FAILED');
    const fields = (env.details?.fields ?? []) as any[];
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({
      field: 'objects.account.viewAllRecords',
      code: 'invalid_value',
      constraint: { principalKind: 'agent', accounts: ['usr_bot'], remedy: { readScope: 'org' } },
    });
    expect(env.message).toContain("'Field Assistant' (usr_bot) directly");
    expect(env.message).toContain('objects.account.viewAllRecords');
    expect(env.message).toContain("readScope to 'org'");
    // The localized guidance: the account by display name, the item in words, no machine names.
    expect(env.userMessage).toContain('Field Assistant');
    expect(env.userMessage).toContain('Account的查看全部');
    expect(env.userMessage).not.toContain('usr_bot');
    expect(env.userMessage).not.toContain('viewAllRecords');
  });

  it('refuses a breaching save of a set an AI account holds through a position', async () => {
    const engine = makeEngine({
      users: [BOT2],
      positions: [{ name: 'analyst', permissionSets: [SET] }, { name: 'clerk', permissionSets: ['other'] }],
      assignments: [{ user_id: 'usr_bot2', position: 'analyst' }],
    });
    const gate = agentHeldPermissionSetEditGate(engine);
    const env = resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: breaching })));
    expect(env).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(env.message).toContain("'Ops Assistant' (usr_bot2) through position 'analyst'");
    expect(env.userMessage).toContain('View All on Account');
  });

  it('refuses a set people and an AI account hold alike, naming only the account, and says to split it', async () => {
    const engine = makeEngine({
      users: [BOT, PERSON],
      grants: [{ user_id: 'usr_ann', permission_set: SET }, { user_id: 'usr_bot', permission_set: SET }],
    });
    const gate = agentHeldPermissionSetEditGate(engine);
    const env = resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: breaching })));
    expect(env.code).toBe('VALIDATION_FAILED');
    const fields = (env.details?.fields ?? []) as any[];
    expect(fields[0].constraint.accounts).toEqual(['usr_bot']);
    expect(env.message).not.toContain('usr_ann');
    expect(env.message).toContain('split it first');
  });

  it('names every breaching item, each a fields[] entry at its path', async () => {
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }] });
    const body = {
      name: SET,
      label: 'Field Ops',
      objects: { account: { allowRead: true, modifyAllRecords: true, viewAllFields: true } },
      systemPermissions: ['manage_users'],
    };
    const env = resolveThrownHttpError(await refusalOf(() => agentHeldPermissionSetEditGate(engine)({ name: SET, body })));
    expect(((env.details?.fields ?? []) as any[]).map((f) => f.field)).toEqual([
      'objects.account.modifyAllRecords',
      'objects.account.viewAllFields',
      'systemPermissions',
    ]);
  });

  it('saves a breaching set only people hold', async () => {
    const engine = makeEngine({ users: [PERSON], grants: [{ user_id: 'usr_ann', permission_set: SET }] });
    await expect(agentHeldPermissionSetEditGate(engine)({ name: SET, body: breaching })).resolves.toBeUndefined();
  });

  it('saves a set an AI account holds when nothing in it breaches the ceiling (readScope org)', async () => {
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }] });
    await expect(agentHeldPermissionSetEditGate(engine)({ name: SET, body: withinCeiling })).resolves.toBeUndefined();
    // Within the ceiling the holders are never read.
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('saves once the breaching item is removed', async () => {
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }] });
    const gate = agentHeldPermissionSetEditGate(engine);
    expect(resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: breaching }))).code).toBe('VALIDATION_FAILED');
    const removed = { ...breaching, objects: { account: { allowRead: true } } };
    await expect(gate({ name: SET, body: removed })).resolves.toBeUndefined();
  });

  it('does not count a grant of another package\'s set of the same name', async () => {
    const engine = makeEngine({
      users: [BOT],
      sets: [{ name: SET }, { name: SET, packageId: OTHER_PKG }],
      grants: [{ user_id: 'usr_bot', permission_set: SET, permission_set_package: OTHER_PKG }],
    });
    await expect(agentHeldPermissionSetEditGate(engine)({ name: SET, body: breaching })).resolves.toBeUndefined();
    // ...and does count it for a save addressed to that package.
    const env = resolveThrownHttpError(
      await refusalOf(() => agentHeldPermissionSetEditGate(engine)({ name: SET, body: breaching, packageId: OTHER_PKG })),
    );
    expect(env.code).toBe('VALIDATION_FAILED');
  });

  it('proceeds, at warn, when the holders cannot be read: the clamp still holds', async () => {
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }], findThrows: true });
    const warn = vi.fn();
    await expect(agentHeldPermissionSetEditGate(engine, { warn })({ name: SET, body: breaching })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain('NOT checked');
  });
});

describe('registerPermissionSetSaveGates', () => {
  it('registers ONE permission gate that runs the packaged-set lock, then the agent-held gate', async () => {
    const gates = new Map<string, (ctx: any) => Promise<void>>();
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }] });
    // No layered read and no registry listing: the lock classifies the name
    // as the organization's own and admits it, so the agent-held gate answers.
    const protocol = { registerAuthoringGate: (type: string, gate: any) => gates.set(type, gate) };
    (engine.registry as any).listItems = () => [];
    expect(registerPermissionSetSaveGates(protocol, engine)).toBe(true);
    expect([...gates.keys()]).toEqual(['permission']);
    const env = resolveThrownHttpError(await refusalOf(() => gates.get('permission')!({ type: 'permission', name: SET, body: breaching })));
    expect(env.code).toBe('VALIDATION_FAILED');
  });

  it('answers a package-declared set with the lock first, before any holder is read', async () => {
    const gates = new Map<string, (ctx: any) => Promise<void>>();
    const engine = makeEngine({ users: [BOT], grants: [{ user_id: 'usr_bot', permission_set: SET }] });
    (engine.registry as any).listItems = (type: string) =>
      type === 'permission' ? [{ name: SET, _packageId: OTHER_PKG, objects: {} }] : [];
    registerPermissionSetSaveGates({ registerAuthoringGate: (type: string, gate: any) => gates.set(type, gate) }, engine);
    const env = resolveThrownHttpError(await refusalOf(() => gates.get('permission')!({ type: 'permission', name: SET, body: breaching })));
    expect(env).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('answers false on a protocol without the seam', () => {
    expect(registerPermissionSetSaveGates({}, makeEngine({}))).toBe(false);
  });
});
