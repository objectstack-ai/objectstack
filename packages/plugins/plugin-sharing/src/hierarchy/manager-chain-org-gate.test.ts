// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The WRITE side. `sys_user.manager_id` may not cross an
// organization boundary, so the `own_and_reports` invariant fails loudly at
// authoring time instead of resting on admin discipline.
//
// Every refusal case here is paired with a NEGATIVE CONTROL that must still
// succeed on the same bench. A gate that refuses everything is not a constraint,
// it is an outage, and the two assertions are what tell those apart.
import { describe, it, expect } from 'vitest';
import {
  assertManagerChainWithinOrganization,
  installManagerChainOrgGuard,
  isCrossOrganizationManagerError,
  CROSS_ORG_MANAGER_ERROR_CODE,
  CROSS_ORG_MANAGER_ERROR_STATUS,
  CROSS_ORG_MANAGER_REASON,
  type GuardableEngine,
} from './manager-chain-org-gate.js';
import { hierarchyWorld } from './hierarchy-world.fixture.js';

const ORG_A = 'org_acme';
const ORG_B = 'org_rival';
const ORG_GROUP = 'org_group';

// Membership bench (sys_member — {user_id, organization_id}):
//   amgr, arep      ∈ orgA           (the same-org control pair)
//   brep            ∈ orgB           (the crossing target)
//   gcfo            ∈ {orgGroup, orgA}  (multi-org: a group officer who also
//                                        holds a plant membership)
//   ghost           ∈ (none)         (unplaced — never provably elsewhere)
function bench(): GuardableEngine & { middlewares: Array<(ctx: unknown, next: () => Promise<void>) => Promise<void>>; mwObjects: Array<string | undefined> } {
  const users = [
    { id: 'amgr', manager_id: null as string | null },
    { id: 'arep', manager_id: null as string | null },
    { id: 'brep', manager_id: null as string | null },
    { id: 'gcfo', manager_id: null as string | null },
    { id: 'ghost', manager_id: null as string | null },
  ];
  const members = [
    { user_id: 'amgr', organization_id: ORG_A },
    { user_id: 'arep', organization_id: ORG_A },
    { user_id: 'brep', organization_id: ORG_B },
    { user_id: 'gcfo', organization_id: ORG_GROUP },
    { user_id: 'gcfo', organization_id: ORG_A },
  ];
  const middlewares: Array<(ctx: unknown, next: () => Promise<void>) => Promise<void>> = [];
  const mwObjects: Array<string | undefined> = [];
  const inOf = (w: any, k: string) => w?.[k]?.$in as string[] | undefined;
  return {
    middlewares,
    mwObjects,
    async find(object, query) {
      const w: any = (query as any)?.where ?? {};
      if (object === 'sys_member') {
        const ids = inOf(w, 'user_id');
        return members.filter((m) => (ids ? ids.includes(m.user_id) : true));
      }
      if (object === 'sys_user') {
        const ids = inOf(w, 'id');
        if (ids) return users.filter((u) => ids.includes(u.id));
        if (w.id != null) return users.filter((u) => u.id === w.id);
        if (w.manager_id !== undefined) return users.filter((u) => u.manager_id === w.manager_id);
        return users;
      }
      return [];
    },
    registerMiddleware(fn, options) {
      middlewares.push(fn);
      mwObjects.push(options?.object);
    },
  };
}

/** The op-context shape the ObjectQL engine hands a middleware. */
const updateCtx = (data: unknown, where?: unknown) => ({
  object: 'sys_user',
  operation: 'update',
  data,
  options: where === undefined ? undefined : { where },
});
const insertCtx = (data: unknown) => ({ object: 'sys_user', operation: 'insert', data });

describe('manager-chain org gate — refuses a crossing link, admits an in-org one', () => {
  it('REFUSES a cross-organization manager_id, with the ADR-0112 envelope (code AND status)', async () => {
    const e = bench();
    // orgB's user is re-parented under orgA's manager: the exact row that used to
    // widen `own_and_reports` across tenants.
    const err = await assertManagerChainWithinOrganization(e, updateCtx({ id: 'brep', manager_id: 'amgr' })).then(
      () => null,
      (x: unknown) => x,
    );
    expect(err, 'the crossing write must be refused').not.toBeNull();
    expect((err as { code?: unknown }).code).toBe(CROSS_ORG_MANAGER_ERROR_CODE);
    expect((err as { status?: unknown }).status).toBe(CROSS_ORG_MANAGER_ERROR_STATUS);
    expect((err as { reason?: unknown }).reason).toBe(CROSS_ORG_MANAGER_REASON);
    expect(isCrossOrganizationManagerError(err)).toBe(true);
    // The message names both people and says what to do: a refusal an admin
    // cannot act on is a support ticket.
    expect((err as Error).message).toContain('brep');
    expect((err as Error).message).toContain('amgr');
    expect((err as Error).message).toContain('Give the two users a shared organization');
  });

  it('the answer counts the organizations; which ones they are goes to the log only', async () => {
    const refused: unknown[] = [];
    const err = await assertManagerChainWithinOrganization(
      bench(), updateCtx({ id: 'brep', manager_id: 'gcfo' }), (link) => refused.push(link),
    ).then(() => null, (x: unknown) => x as Error);
    expect(err).toMatchObject({ details: { userId: 'brep', managerId: 'gcfo', userOrganizations: 1, managerOrganizations: 2 } });
    for (const org of [ORG_A, ORG_B, ORG_GROUP]) expect(JSON.stringify([err, err!.message])).not.toContain(org);
    expect(refused).toEqual([
      { userId: 'brep', managerId: 'gcfo', userOrganizationIds: [ORG_B], managerOrganizationIds: [ORG_A, ORG_GROUP] },
    ]);
  });

  it('NEGATIVE CONTROL: a same-organization manager_id still succeeds on the same bench', async () => {
    const e = bench();
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'arep', manager_id: 'amgr' })),
    ).resolves.toBeUndefined();
  });

  it('multi-org membership: sharing ANY organization is enough (share an org, not the org)', async () => {
    const e = bench();
    // gcfo ∈ {orgGroup, orgA}; arep ∈ {orgA} — one shared org, so this is a
    // legitimate chain and must NOT be refused. Encoding "share THE org" would
    // have broken it.
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'arep', manager_id: 'gcfo' })),
    ).resolves.toBeUndefined();
    // ...and the same manager is still refused for orgB's user: the multi-org
    // allowance widens the manager's reach to orgs they are IN, not to all orgs.
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'brep', manager_id: 'gcfo' })),
    ).rejects.toThrow(/may not cross an organization boundary/);
  });

  it('absence of membership evidence is never a refusal (either side)', async () => {
    const e = bench();
    // Unplaced report under an orgA manager, and an orgA report under an
    // unplaced manager. Neither is PROVABLY elsewhere — refusing here would fire
    // on every user created before the membership reconciler binds them.
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'ghost', manager_id: 'amgr' })),
    ).resolves.toBeUndefined();
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'arep', manager_id: 'ghost' })),
    ).resolves.toBeUndefined();
  });

  it('writes that do not touch manager_id are untouched, and clearing the link is always allowed', async () => {
    const e = bench();
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'brep', name: 'renamed' })),
    ).resolves.toBeUndefined();
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ id: 'brep', manager_id: null })),
    ).resolves.toBeUndefined();
  });

  it('the by-id where form is honoured when the payload carries no id', async () => {
    const e = bench();
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ manager_id: 'amgr' }, { id: 'brep' })),
    ).rejects.toThrow(/may not cross an organization boundary/);
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ manager_id: 'amgr' }, { id: 'arep' })),
    ).resolves.toBeUndefined();
  });

  it('a bulk re-parent is judged row by row — one crossing row refuses the write', async () => {
    const e = bench();
    // `{ id: { $in: [...] } }` is the shape a multi-row admin re-parent sends.
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ manager_id: 'amgr' }, { id: { $in: ['arep', 'brep'] } })),
    ).rejects.toThrow(/may not cross an organization boundary/);
    // The same bulk write WITHOUT the crossing row goes through.
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ manager_id: 'amgr' }, { id: { $in: ['arep', 'ghost'] } })),
    ).resolves.toBeUndefined();
  });

  it('a predicate-shaped bulk update is resolved through the engine, not waved through', async () => {
    const e = bench();
    // No id anywhere on the payload or the where — the gate has to ask the
    // engine which rows this lands on. `manager_id: null` matches every bench
    // user, brep included.
    await expect(
      assertManagerChainWithinOrganization(e, updateCtx({ manager_id: 'amgr' }, { manager_id: null })),
    ).rejects.toThrow(/may not cross an organization boundary/);
  });

  it('INSERT carrying a pre-assigned id is judged too (the import path)', async () => {
    const e = bench();
    // A CSV/API import that supplies both the id and the manager — one of the
    // two writers this gate is for.
    await expect(
      assertManagerChainWithinOrganization(e, insertCtx({ id: 'brep', manager_id: 'amgr' })),
    ).rejects.toThrow(/may not cross an organization boundary/);
    await expect(
      assertManagerChainWithinOrganization(e, insertCtx([{ id: 'arep', manager_id: 'amgr' }])),
    ).resolves.toBeUndefined();
    // A genuinely new row (no id) can hold no membership, so there is nothing to
    // refuse — the invariant is carried for it by the later membership write.
    await expect(
      assertManagerChainWithinOrganization(e, insertCtx({ email: 'new@example.com', manager_id: 'amgr' })),
    ).resolves.toBeUndefined();
  });

  it('a batch insert judges each row against its own manager, not against every manager in the batch', async () => {
    const e = bench();
    // Two links, one per organization, each fine on its own. `brep` reports to a
    // user who is in no organization, `arep` to one of its own.
    await expect(
      assertManagerChainWithinOrganization(
        e,
        insertCtx([{ id: 'arep', manager_id: 'amgr' }, { id: 'brep', manager_id: 'ghost' }]),
      ),
    ).resolves.toBeUndefined();
    // The same batch with one crossing link is refused, and names that link.
    await expect(
      assertManagerChainWithinOrganization(
        e,
        insertCtx([{ id: 'arep', manager_id: 'amgr' }, { id: 'brep', manager_id: 'gcfo' }]),
      ),
    ).rejects.toMatchObject({ details: { userId: 'brep', managerId: 'gcfo' } });
  });

  it('non-write operations on sys_user, and writes to other objects, are ignored', async () => {
    const e = bench();
    await expect(
      assertManagerChainWithinOrganization(e, { object: 'sys_user', operation: 'find', data: { manager_id: 'amgr' } }),
    ).resolves.toBeUndefined();
    await expect(
      assertManagerChainWithinOrganization(e, { object: 'sys_member', operation: 'update', data: { id: 'brep', manager_id: 'amgr' } }),
    ).resolves.toBeUndefined();
  });
});

describe('manager-chain org gate — a lookup that does not finish', () => {
  const failing = (object: string, error: Error): GuardableEngine => {
    const base = bench();
    return { find: async (name, query) => { if (name === object) throw error; return base.find(name, query); } };
  };

  it('the memberships cannot be read: the write stops with that error', async () => {
    const e = failing('sys_member', new Error('store down'));
    await expect(assertManagerChainWithinOrganization(e, updateCtx({ id: 'arep', manager_id: 'amgr' }))).rejects.toThrow('store down');
  });

  it('the rows a predicate names cannot be read: the write stops with that error', async () => {
    const e = failing('sys_user', new Error('store down'));
    await expect(assertManagerChainWithinOrganization(e, updateCtx({ manager_id: 'amgr' }, { manager_id: null }))).rejects.toThrow('store down');
  });

  it('CONTROL: a deployment that has no membership object at all refuses nothing', async () => {
    const e = failing('sys_member', Object.assign(new Error("Object 'sys_member' not found"), { code: 'OBJECT_NOT_FOUND' }));
    await expect(assertManagerChainWithinOrganization(e, updateCtx({ id: 'brep', manager_id: 'amgr' }))).resolves.toBeUndefined();
  });

  it('the users a predicate names, and their memberships, are read over more than one page', async () => {
    const pad = (n: number) => String(n).padStart(5, '0');
    const { engine } = hierarchyWorld({
      sys_user: [...Array(2500).keys()].map((n) => ({ id: `u${pad(n)}`, manager_id: null })),
      sys_member: [
        ...[...Array(1_500).keys()].map((n) => ({ id: `a${pad(n)}`, user_id: 'u00000', organization_id: n === 0 ? ORG_A : `org_${n}` })),
        { id: 'b1', user_id: 'mgr', organization_id: ORG_A },
        { id: 'b2', user_id: 'u02499', organization_id: ORG_B },
      ],
    });
    await expect(assertManagerChainWithinOrganization(engine, updateCtx({ manager_id: 'mgr' }, { manager_id: null })))
      .rejects.toMatchObject({ details: { userId: 'u02499' } });
  });
});

describe('manager-chain org gate — installation', () => {
  it('registers one middleware, keyed to no object (#47749), that refuses BEFORE the write reaches the driver', async () => {
    const e = bench();
    expect(installManagerChainOrgGuard(e)).toBe(true);
    expect(e.middlewares).toHaveLength(1);
    expect(e.mwObjects).toEqual([undefined]);

    let wrote = false;
    const runWrite = async (ctx: unknown) => {
      await e.middlewares[0](ctx, async () => {
        wrote = true;
      });
    };
    await expect(runWrite(updateCtx({ id: 'brep', manager_id: 'amgr' }))).rejects.toThrow(
      /may not cross an organization boundary/,
    );
    expect(wrote, 'a refused write must never reach next()').toBe(false);

    await runWrite(updateCtx({ id: 'arep', manager_id: 'amgr' }));
    expect(wrote, 'the in-org control still writes').toBe(true);
  });

  it('there is NO isSystem exemption — the import/adapter path is gated like any other', async () => {
    const e = bench();
    installManagerChainOrgGuard(e);
    // better-auth's adapter and the REST import runner both write under
    // `isSystem: true`. Every AUTHORIZATION middleware early-returns on that by
    // design; this is a data-integrity invariant, so it must not.
    await expect(
      e.middlewares[0](
        { ...updateCtx({ id: 'brep', manager_id: 'amgr' }), context: { isSystem: true } },
        async () => {},
      ),
    ).rejects.toThrow(/may not cross an organization boundary/);
  });

  it('reports false when the engine has no registerMiddleware seam', () => {
    const engineWithoutSeam = { find: async () => [] } as GuardableEngine;
    expect(installManagerChainOrgGuard(engineWithoutSeam)).toBe(false);
  });
});
