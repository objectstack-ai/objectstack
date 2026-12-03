// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D4] Two members of one queue claim the same parked row at the same
 * moment, over the REAL stack: `ObjectQL`, `SqlDriver` on better-sqlite3
 * `:memory:` (a single-connection pool), `SecurityPlugin` and
 * `SharingService`. Exactly one claim lands and the stored owner is the winner:
 * that is the invariant, in every cell of this file.
 *
 * What the loser is told depends on when its authorization gate reads the row
 * (ADR-0142 D4 as ruled on #39065, option B). A loser whose gate read the row
 * unowned, before the winner committed, answers `409 CONCURRENT_UPDATE`. A
 * loser whose gate runs after the winner's commit is answered as any request
 * is at that moment: `404 RECORD_NOT_FOUND` under `private` (the row left its
 * sight) and `403 PERMISSION_DENIED` under `public_read` (it can read the row
 * but not edit it). So every loser is answered from the set 409, 404, 403.
 *
 * The lockstep cells below start both claims in the same tick with no I/O on
 * either path, so both gates read the parked row before either commits, and
 * they pin the 409. The I/O-tick cells put one awaited I/O tick ahead of one
 * claimant, the order a cold first request or any networked door produces,
 * and pin the invariant and the set.
 *
 * The lockstep cells cross the two answers a lost race used to get with the two unit
 * shapes the engine has: an object with no metadata update hook opens no unit
 * of work for the write; one with a metadata `beforeUpdate` hook opens the
 * after-abort unit (`opensAfterAbortUnit`'s side-writing term), and so does one
 * whose only metadata hook is a blocking `afterUpdate` (its aborting term, the
 * fifth cell). When that unit enclosed the middleware chain, the loser's whole write — the authorization gate's
 * caller-scoped pre-image read included — waited on the single connection for
 * the winner's commit, and then read a row it no longer owned: `private`
 * answered 404 (it cannot see the row), `public_read` answered 403 (it can see
 * it but not edit it). The unit now opens around the engine body only, so both
 * gates read the parked row and the conditional write decides.
 *
 * The rest of the file is the non-regression half: a true not-found still
 * answers 404, and a row the caller cannot read still answers as not found
 * (no existence leak), on the hooked object whose writes open the unit.
 */

import { access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;
const CASE = 'cq_case';
const ORG = 'org_cq';
const QUEUE = 'cq_intake';
const A = 'usr_cq_a';
const B = 'usr_cq_b';
/** Rounds per cell: the race is a scheduling fact, so one round proves little. */
const ROUNDS = 25;
const SET = PermissionSetSchema.parse({
  name: 'cq_member',
  objects: { [CASE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});
/** A user in no queue, holding no share: a transfer-grant holder from outside the queue. */
const C = 'usr_cq_c';
/** The two permissions that satisfy the gate's transfer grant on the case object. */
const TRANSFER_SETS = {
  allowTransfer: PermissionSetSchema.parse({
    name: 'cq_transfer',
    objects: { [CASE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true } },
  }),
  modifyAllRecords: PermissionSetSchema.parse({
    name: 'cq_modify_all',
    objects: { [CASE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, modifyAllRecords: true } },
  }),
} as const;
const SETS = [MEMBER_DEFAULT, SET, TRANSFER_SETS.allowTransfer, TRANSFER_SETS.modifyAllRecords];
const memberOf = (userId: string) => ({
  userId, tenantId: ORG, positions: ['org_member'], permissions: [SET.name, 'member_default'], posture: 'MEMBER',
});
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };

type HookShape = 'none' | 'beforeUpdate' | 'afterUpdate';

async function boot(opts: { sharingModel: 'private' | 'public_read'; hook: HookShape }) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.claim-race', name: 'claim race', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [SysRecordShare, SysUser, SysOrganization, SysMember, SysUserPosition, SysUserPermissionSet, {
      name: CASE, label: 'Case', sharingModel: opts.sharingModel, tenancy: { enabled: false },
      fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' } },
    }],
  } as never);
  await engine.syncSchemas();
  if (opts.hook !== 'none') {
    // A metadata-bound hook that does nothing: its presence alone is what
    // makes the engine open the after-abort unit for this object's updates —
    // any `beforeUpdate` (side-writing term), or a blocking `afterUpdate` whose
    // `onError` is `abort` (aborting term).
    const hook = opts.hook === 'afterUpdate'
      ? { name: 'cq_after', object: CASE, events: ['afterUpdate'], onError: 'abort', handler: () => {} }
      : { name: 'cq_touch', object: CASE, events: ['beforeUpdate'], handler: () => {} };
    bindHooksToEngine(engine as never, [hook as never], { packageId: 'app:cq', logger: QUIET as never });
  }
  await engine.insert('sys_user', [A, B, C].map((id) => ({ id, name: id, email: `${id}@cq.test` })), SYS);
  await engine.insert('sys_organization', [{ id: ORG, name: 'CQ', slug: 'cq' }], SYS);
  let securityService: unknown;
  let sharing: SharingService | undefined;
  const queues = {
    queuesOf: async (u: string) => ([A, B].includes(u) ? [QUEUE] : []),
    isMember: async (u: string, q: string) => q === QUEUE && [A, B].includes(u),
  };
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission' ? SETS.find((s) => s.name === name) ?? null : engine.getSchema(name) ?? null,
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
  sharing = new SharingService({ engine: engine as never, securityService: () => securityService as never, ownershipQueues: () => queues as never });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as never, { object: '*' });
  return engine;
}

/** Seed a row straight through the driver, below every gate. */
const seed = (engine: ObjectQL, row: Record<string, unknown>) =>
  (engine as any).getDriver(CASE).create(CASE, row);
const claim = (engine: ObjectQL, id: string, user: string) =>
  engine.update(CASE, { id, owner_id: user }, { where: { id }, context: memberOf(user) } as never);
const outcome = (r: PromiseSettledResult<unknown>): string =>
  r.status === 'fulfilled' ? 'fulfilled' : `${(r.reason as any)?.code}/${(r.reason as any)?.status}`;

const HOOK_LABEL: Record<HookShape, string> = {
  none: 'no hook (no unit)',
  beforeUpdate: 'metadata beforeUpdate hook (the unit opens)',
  afterUpdate: 'only a blocking metadata afterUpdate hook (the unit opens)',
};
const CELLS: ReadonlyArray<{ sharingModel: 'private' | 'public_read'; hook: HookShape }> = [
  { sharingModel: 'private', hook: 'none' },
  { sharingModel: 'private', hook: 'beforeUpdate' },
  { sharingModel: 'public_read', hook: 'none' },
  { sharingModel: 'public_read', hook: 'beforeUpdate' },
  { sharingModel: 'private', hook: 'afterUpdate' },
];

for (const { sharingModel, hook } of CELLS) {
  describe(`[ADR-0142 D4] concurrent claims — ${sharingModel} OWD, ${HOOK_LABEL[hook]}`, () => {
    it(`exactly one claim lands and every loser answers 409 CONCURRENT_UPDATE, over ${ROUNDS} rounds`, async () => {
      const engine = await boot({ sharingModel, hook });
      const losers: Record<string, number> = {};
      for (let round = 0; round < ROUNDS; round++) {
        const id = `case_${round}`;
        await seed(engine, { id, name: 'parked', owner_id: null, queue: QUEUE });
        const settled = await Promise.allSettled([claim(engine, id, A), claim(engine, id, B)]);
        const won = settled.flatMap((r, i) => (r.status === 'fulfilled' ? [[A, B][i]] : []));
        expect(won, `round ${round}: ${settled.map(outcome).join(' | ')}`).toHaveLength(1);
        for (const r of settled) {
          if (r.status === 'rejected') {
            const key = outcome(r);
            losers[key] = (losers[key] ?? 0) + 1;
          }
        }
        const stored = await engine.findOne(CASE, { where: { id } } as never, SYS);
        expect((stored as any)?.owner_id, `round ${round}: the stored owner is the winner`).toBe(won[0]);
      }
      expect(losers).toEqual({ 'CONCURRENT_UPDATE/409': ROUNDS });
    });
  });
}

/** The answers a losing claim may get (ruling B on #39065), as `code/status`. */
const LOSER_ANSWERS = new Set(['CONCURRENT_UPDATE/409', 'RECORD_NOT_FOUND/404', 'PERMISSION_DENIED/403']);
/**
 * One real I/O tick: a failed `fs.access` completes on the libuv pool, so its
 * callback waits for the event loop while the other claimant's synchronous
 * better-sqlite3 write runs to its commit.
 */
const ioTick = () => access(join(tmpdir(), `claim-race-io-tick-${process.pid}-missing`)).catch(() => undefined);

for (const sharingModel of ['private', 'public_read'] as const) {
  describe(`[ADR-0142 D4] concurrent claims, one I/O tick ahead of one claimant — ${sharingModel} OWD`, () => {
    it(`exactly one claim lands and the loser is answered from 409, 404, 403, over ${ROUNDS} rounds`, async () => {
      const engine = await boot({ sharingModel, hook: 'none' });
      const losers: Record<string, number> = {};
      for (let round = 0; round < ROUNDS; round++) {
        const id = `case_io_${round}`;
        await seed(engine, { id, name: 'parked', owner_id: null, queue: QUEUE });
        // The tick goes ahead of A on even rounds and of B on odd ones, so
        // neither claimant's position decides the outcome.
        const [first, late] = round % 2 === 0 ? [B, A] : [A, B];
        const settled = await Promise.allSettled([
          claim(engine, id, first),
          ioTick().then(() => claim(engine, id, late)),
        ]);
        const won = settled.flatMap((r, i) => (r.status === 'fulfilled' ? [[first, late][i]] : []));
        expect(won, `round ${round}: ${settled.map(outcome).join(' | ')}`).toHaveLength(1);
        const stored = await engine.findOne(CASE, { where: { id } } as never, SYS);
        expect((stored as any)?.owner_id, `round ${round}: the stored owner is the winner`).toBe(won[0]);
        for (const r of settled) {
          if (r.status === 'rejected') {
            const key = outcome(r);
            expect(LOSER_ANSWERS.has(key), `round ${round}: loser answered ${key}`).toBe(true);
            losers[key] = (losers[key] ?? 0) + 1;
          }
        }
      }
      // The tick did reach the gate: at least one loser was answered after the
      // winner's commit (404 or 403). Without this the cells would only repeat
      // the lockstep ones above.
      const late = Object.entries(losers).filter(([k]) => k !== 'CONCURRENT_UPDATE/409').reduce((n, [, c]) => n + c, 0);
      expect(late, JSON.stringify(losers)).toBeGreaterThan(0);
    });
  });
}

/**
 * Holders of the transfer grant, measured and pinned as they stand (contract
 * review 7365351117 on PR #39233).
 *
 * Ruling B's invariant above, exactly one owner and each loser answered 409,
 * 404 or 403, is for claimants WITHOUT the transfer grant. The grant is the
 * gate's `hasTransferGrant()`: `allowTransfer`, or `modifyAllRecords`, which
 * satisfies it alone. A holder's owner write is a transfer, not a claim: it
 * skips the conditional write, so two holders both succeed and the last
 * writer owns the row. A holder is not a loser.
 *
 * `allowTransfer` opens an ownership change only on a row the holder can
 * already read and edit, because the row check runs first. So a holder of
 * `allowTransfer` alone, outside the queue and with no share, who writes after
 * a member's claim committed, is answered as any request is: 404 under
 * `private`, 403 under `public_read`, and the member stays the owner.
 * `modifyAllRecords` opens the row too, so that holder's write lands.
 */
const TRANSFER_ROUNDS = 4;
const holderOf = (userId: string, grant: keyof typeof TRANSFER_SETS) => ({
  ...memberOf(userId), permissions: [TRANSFER_SETS[grant].name, SET.name, 'member_default'],
});
const transferAs = (engine: ObjectQL, id: string, user: string, grant: keyof typeof TRANSFER_SETS) =>
  engine.update(CASE, { id, owner_id: user }, { where: { id }, context: holderOf(user, grant) } as never);
const answerOf = (p: Promise<unknown>): Promise<string> =>
  p.then(() => 'ok', (e: unknown) => `${(e as any)?.code}/${(e as any)?.status}`);
const ownerOf = async (engine: ObjectQL, id: string): Promise<unknown> =>
  ((await engine.findOne(CASE, { where: { id } } as never, SYS)) as any)?.owner_id;

for (const sharingModel of ['private', 'public_read'] as const) {
  describe(`[ADR-0142 D4] transfer-grant holders are not claimants — ${sharingModel} OWD`, () => {
    for (const grant of ['allowTransfer', 'modifyAllRecords'] as const) {
      it(`two ${grant} holders writing an unowned record at once both succeed; the last writer owns it`, async () => {
        const engine = await boot({ sharingModel, hook: 'none' });
        for (let round = 0; round < TRANSFER_ROUNDS; round++) {
          const id = `case_tx_${grant}_${round}`;
          await seed(engine, { id, name: 'parked', owner_id: null, queue: QUEUE });
          const answers = await Promise.all([answerOf(transferAs(engine, id, A, grant)), answerOf(transferAs(engine, id, B, grant))]);
          expect(answers, `round ${round}`).toEqual(['ok', 'ok']);
          expect(await ownerOf(engine, id), `round ${round}: the last writer owns the row`).toBe(B);
        }
      });
    }

    const late: Record<'allowTransfer' | 'modifyAllRecords', { answer: string; owner: string }> = {
      modifyAllRecords: { answer: 'ok', owner: C },
      allowTransfer: sharingModel === 'private'
        ? { answer: 'RECORD_NOT_FOUND/404', owner: A }
        : { answer: 'PERMISSION_DENIED/403', owner: A },
    };
    for (const grant of ['modifyAllRecords', 'allowTransfer'] as const) {
      const { answer, owner } = late[grant];
      it(`a ${grant} holder outside the queue, after a member's claim committed: ${answer}, owner ${owner === C ? 'moves to the holder' : 'stays the member'}`, async () => {
        const engine = await boot({ sharingModel, hook: 'none' });
        for (let round = 0; round < TRANSFER_ROUNDS; round++) {
          const id = `case_late_${grant}_${round}`;
          await seed(engine, { id, name: 'parked', owner_id: null, queue: QUEUE });
          expect(await answerOf(claim(engine, id, A)), `round ${round}: the member's claim`).toBe('ok');
          expect(await answerOf(transferAs(engine, id, C, grant)), `round ${round}: the holder's write`).toBe(answer);
          expect(await ownerOf(engine, id), `round ${round}: the stored owner`).toBe(owner);
        }
      });
    }
  });
}

describe('[ADR-0142 D4] the unit around the engine body keeps the gate\'s refusals — private OWD, hooked object', () => {
  it('a row that is gone still answers 404 RECORD_NOT_FOUND', async () => {
    const engine = await boot({ sharingModel: 'private', hook: 'beforeUpdate' });
    await seed(engine, { id: 'case_gone', name: 'parked', owner_id: null, queue: QUEUE });
    await engine.delete(CASE, { where: { id: 'case_gone' }, context: { isSystem: true } } as never);
    const err = await claim(engine, 'case_gone', A).then(() => undefined, (e: unknown) => e);
    expect(err).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
  });

  it('a row the caller cannot read answers as not found, never as forbidden', async () => {
    const engine = await boot({ sharingModel: 'private', hook: 'beforeUpdate' });
    await seed(engine, { id: 'case_theirs', name: 'owned', owner_id: B, queue: null });
    const err = await claim(engine, 'case_theirs', A).then(() => undefined, (e: unknown) => e);
    expect(err).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    const stored = await engine.findOne(CASE, { where: { id: 'case_theirs' } } as never, SYS);
    expect((stored as any)?.owner_id).toBe(B);
  });
});
