// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#14010] `Hook.runAs` — the declared execution identity of a hook's `ctx.api`
 * data operations. Ruling 2026-09-01 (director batch #22, maintainer 「同意」):
 * `'system' | 'user' | 'inherit'`, default `'inherit'`.
 *
 * ## What the card measured, and what these pins therefore have to say
 *
 * An app wanted a column COMPUTED and never hand-written. Authoring
 * `editable: false` for the persona refuses the direct `PATCH` — and refuses
 * the cross-object hook that maintains the column, because the hook's
 * `ctx.api` is a `ScopedContext` over the TRIGGERING write's context. The
 * guard and the legitimate writer were the same door. So the pins below are
 * about ONE question: **what execution context does a hook's `ctx.api` present
 * to the middleware chain?** They read it where `plugin-security` reads it —
 * `opCtx.context` at the engine middleware seam — rather than at the driver,
 * because that is the seam whose `isSystem` short-circuit precedes the
 * field-level write check (`security-plugin.ts`, step 2.5).
 *
 * ## Two layers, deliberately
 *
 *  1. `wrapDeclarativeHook` over a REAL `ScopedContext` whose engine is a
 *     recorder — the surgical layer, where "the engine was never called" is
 *     assertable, which is the whole point of the `'user'` refusal.
 *  2. A real `ObjectQL` + stub driver dispatch — the assembly layer, which is
 *     what proves `buildHookApi` produces an api the wrapper can derive from
 *     at all. Without it every pin in layer 1 could pass while every real hook
 *     that declared `runAs` threw.
 *
 * The scope fence (ruling item 5) is measured, not asserted in prose: the
 * TRIGGERING operation's own context is read back at the same seam and shown
 * unchanged under `runAs: 'system'`.
 */

import { describe, it, expect } from 'vitest';
import {
  appAutomationElevationOf,
  appAutomationOwnerOf,
  markAppAutomationElevation,
  shippedByPackage,
  storedInEnvironment,
  withAppAutomationOwner,
  type AppAutomationOwner,
} from '@objectstack/core';
import { apiOfBodyOwner } from './body-owner-api.js';
import { platformSystemApi } from './platform-system-api.js';
import { ObjectQL, ScopedContext } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
import { wrapDeclarativeHook } from './hook-wrappers.js';
import {
  HookUnscopedDataAccessError,
  HOOK_UNSCOPED_DATA_ACCESS_CODE,
  HOOK_UNSCOPED_DATA_ACCESS_STATUS,
  SEED_USER_GRANTS,
  hookRunAs,
  recordFiringHook,
} from './hook-run-as.js';
import { openBatchContext } from './batch-hooks.js';
import { keepStoredHookRow } from './hook-stored-row.js';
import { assertEngineDeleteDispatch } from './engine-delete-dispatch.js';
import { assertEngineUpdateDispatch } from './engine-update-dispatch.js';
// [#26049] The published face, loaded with the file rather than inside the
// case that reads it: the entry pulls the rest of the package's module graph,
// which cost ~2.5 s inside that case on a quiet box and crossed its 5 s budget
// under merge-queue load. Same module, same assertions; only where the load
// is paid moved.
import * as entry from './index.js';
import type { Hook, HookContext } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';

const silentLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

/** The triggering operator: a real user, no elevation — the card's persona. */
const OPERATOR: ExecutionContext = {
  userId: 'usr_operator',
  tenantId: 'org_1',
  positions: ['member'],
  permissions: ['member_default'],
  isSystem: false,
} as ExecutionContext;

/** A trigger that resolved NO user: an `isSystem` service write, a system flow node. */
const USERLESS: ExecutionContext = { isSystem: true, positions: [], permissions: [] } as ExecutionContext;

/** The email `usr_operator`'s stored `sys_user` row carries in the grants-answering engine below (#24639). */
const STORED_EMAIL = 'operator@example.test';

// ---------------------------------------------------------------------------
// Layer 1 — the wrapper over a real ScopedContext whose engine records.
// ---------------------------------------------------------------------------

/** Records the `context` every data operation carries — the security seam's input. */
function recordingEngine() {
  const seen: Array<{ method: string; context: unknown }> = [];
  const engine: any = {
    seen,
    async insert(_o: string, _d: unknown, options: any) { seen.push({ method: 'insert', context: options?.context }); return { id: 'r1' }; },
    // The shared dispatch predicates, so this double can never be LOOSER than
    // ObjectQL itself about which write shapes it accepts
    // (`check:engine-double-contract`).
    async update(_o: string, _d: unknown, options: any) {
      // Both arguments: the address may ride the PAYLOAD (`update({ id, … })`,
      // the shape a hook writes) or `options.where` — passing only the bag
      // refuses a call the real engine accepts.
      assertEngineUpdateDispatch(_d as any, options);
      seen.push({ method: 'update', context: options?.context });
      return { id: 'r1' };
    },
    async find(_o: string, query: any) { seen.push({ method: 'find', context: query?.context }); return []; },
    async delete(_o: string, options: any) {
      assertEngineDeleteDispatch(options);
      seen.push({ method: 'delete', context: options?.context });
      return true;
    },
  };
  return engine;
}

function makeCtx(execCtx: ExecutionContext, engine: any, overrides: Partial<HookContext> = {}): HookContext {
  return {
    object: 'account',
    event: 'afterInsert',
    input: { data: { name: 'acme' } },
    session: { userId: execCtx.userId, organizationId: execCtx.tenantId },
    api: new ScopedContext(execCtx, engine),
    ql: undefined,
    ...overrides,
  } as unknown as HookContext;
}

function hookOf(runAs: unknown, extra: Partial<Hook> = {}): Hook {
  return {
    name: 'stamp_grade',
    object: 'account',
    events: ['afterInsert'],
    priority: 100,
    ...(runAs === undefined ? {} : { runAs }),
    ...extra,
  } as unknown as Hook;
}

describe('#14010 Hook.runAs — the identity a hook\'s ctx.api presents', () => {
  it("'inherit' hands the engine-built api through BY REFERENCE — the default is today's behaviour", async () => {
    const engine = recordingEngine();
    const ctx = makeCtx(OPERATOR, engine);
    const original = ctx.api;
    let seenInside: unknown;

    const wrapped = wrapDeclarativeHook(hookOf('inherit'), async (c) => {
      seenInside = c.api;
      await (c.api as any).object('grade').insert({ v: 1 });
    }, { logger: silentLogger });
    await wrapped(ctx);

    // Reference equality, not deep equality: "byte-identical to today" is a
    // claim about the object the handler is handed, and a structurally equal
    // copy would satisfy a deep comparison while being a new derivation.
    expect(seenInside).toBe(original);
    expect(engine.seen).toEqual([{ method: 'insert', context: OPERATOR }]);
  });

  it('an ABSENT runAs behaves exactly as `inherit` — an existing hook is unaffected', async () => {
    const engine = recordingEngine();
    const ctx = makeCtx(OPERATOR, engine);
    const original = ctx.api;
    let seenInside: unknown;

    const wrapped = wrapDeclarativeHook(hookOf(undefined), async (c) => { seenInside = c.api; }, { logger: silentLogger });
    await wrapped(ctx);

    expect(hookRunAs({ name: 'stamp_grade' })).toBe('inherit');
    expect(seenInside).toBe(original);
  });

  it("'system' ELEVATES the hook's data operations — and carries the operator through (#5494)", async () => {
    const engine = recordingEngine();
    const ctx = makeCtx(OPERATOR, engine);

    const wrapped = wrapDeclarativeHook(hookOf('system'), async (c) => {
      await (c.api as any).object('account').update({ id: 'acct_1', current_grade: 'A' });
    }, { logger: silentLogger });
    await wrapped(ctx);

    const context = engine.seen[0]!.context as ExecutionContext;
    // The flag the security middleware short-circuits on, BEFORE its
    // field-level write check — which is what makes `editable: false` and a
    // hook-maintained column able to coexist at all.
    expect(context.isSystem).toBe(true);
    // Elevation is authorization, not anonymity: the operator rides along, so
    // the audit stamps (which gate on `session.userId`, never on `isSystem`)
    // still name them. `updated_by` does not become a system principal.
    expect(context.userId).toBe('usr_operator');
    expect(context.tenantId).toBe('org_1');
  });

  it("'user' DE-ELEVATES — a hook fired by an elevated write is pinned to the trigger's user", async () => {
    const engine = recordingEngine();
    // The realistic shape: an elevated service write that still names its
    // operator (the #3783 approvals mirror's `{ isSystem: true, userId }`).
    const elevatedButAttributed = { ...OPERATOR, isSystem: true } as ExecutionContext;
    const ctx = makeCtx(elevatedButAttributed, engine);

    const wrapped = wrapDeclarativeHook(hookOf('user'), async (c) => {
      await (c.api as any).object('account').update({ id: 'acct_1', current_grade: 'A' });
    }, { logger: silentLogger });
    await wrapped(ctx);

    // The hook's own write, not the grants resolution the pin now issues
    // first (#24497, pinned in its own block below).
    const context = engine.seen.find((e: { method: string }) => e.method === 'update')!.context as ExecutionContext;
    expect(context.isSystem).toBe(false);
    expect(context.userId).toBe('usr_operator');
  });

  describe("'user' with NO trigger user — the refusal, not a fall-open (#3760's posture)", () => {
    it('refuses the data operation with the ADR-0112 envelope, and the engine is never called', async () => {
      const engine = recordingEngine();
      const ctx = makeCtx(USERLESS, engine);
      let thrown: any;

      const wrapped = wrapDeclarativeHook(hookOf('user', { onError: 'abort' }), async (c) => {
        await (c.api as any).object('account').update({ id: 'acct_1', current_grade: 'A' });
      }, { logger: silentLogger });
      try { await wrapped(ctx); } catch (e) { thrown = e; }

      // Envelope first: code AND status, per the standard clause. A bare
      // "it threw" would pass for a TypeError from a missing member, which is
      // exactly the failure shape this card exists to end.
      expect(thrown).toBeInstanceOf(HookUnscopedDataAccessError);
      expect(thrown.code).toBe(HOOK_UNSCOPED_DATA_ACCESS_CODE);
      expect(thrown.status).toBe(HOOK_UNSCOPED_DATA_ACCESS_STATUS);
      expect(thrown.hook).toBe('stamp_grade');
      // The remedy the author can act on, and the reason.
      expect(thrown.message).toContain("runAs: 'system'");
      expect(thrown.message).toContain('refused by the security plugin where one is composed, unscoped where none is');
      // The decisive half: refusing means the operation did NOT run unscoped.
      expect(engine.seen).toEqual([]);
    });

    it('refuses `transaction()` too — both doors, not just `object()`', async () => {
      const engine = recordingEngine();
      const ctx = makeCtx(USERLESS, engine);
      let thrown: any;

      const wrapped = wrapDeclarativeHook(hookOf('user'), async (c) => {
        await (c.api as any).transaction(async () => 'never');
      }, { logger: silentLogger });
      try { await wrapped(ctx); } catch (e) { thrown = e; }

      expect(thrown?.code).toBe(HOOK_UNSCOPED_DATA_ACCESS_CODE);
      expect(engine.seen).toEqual([]);
    });

    it('a `user` hook that touches NO data still runs — the refusal is at the data door', async () => {
      const engine = recordingEngine();
      const ctx = makeCtx(USERLESS, engine);
      let ran = false;

      const wrapped = wrapDeclarativeHook(hookOf('user'), async () => { ran = true; }, { logger: silentLogger });
      await expect(wrapped(ctx)).resolves.toBeUndefined();
      expect(ran).toBe(true);
    });
  });

  describe('the swap is scoped to the handler call', () => {
    it('restores ctx.api after the handler returns, and after it throws', async () => {
      const engine = recordingEngine();
      const ctx = makeCtx(OPERATOR, engine);
      const original = ctx.api;

      await wrapDeclarativeHook(hookOf('system'), async () => {}, { logger: silentLogger })(ctx);
      expect(ctx.api).toBe(original);

      const boom = wrapDeclarativeHook(hookOf('system'), async () => { throw new Error('boom'); }, { logger: silentLogger });
      await expect(boom(ctx)).rejects.toThrow('boom');
      expect(ctx.api).toBe(original);
    });

    it('a fire-and-forget after* hook keeps its derived api past the synchronous restore', async () => {
      // The restore runs in a `finally` that fires before an async handler's
      // first `await` resumes, so a shared ctx would silently un-elevate the
      // very writes an author declared `runAs` for.
      const engine = recordingEngine();
      const ctx = makeCtx(OPERATOR, engine);
      const original = ctx.api;
      let resolveGate: () => void = () => {};
      const gate = new Promise<void>((r) => { resolveGate = r; });
      let done: () => void = () => {};
      const finished = new Promise<void>((r) => { done = r; });

      const wrapped = wrapDeclarativeHook(hookOf('system', { async: true }), async (c) => {
        await gate;
        await (c.api as any).object('account').update({ id: 'acct_1', current_grade: 'A' });
        done();
      }, { logger: silentLogger });

      await wrapped(ctx);
      // The engine's own api is already back on the shared context…
      expect(ctx.api).toBe(original);
      resolveGate();
      await finished;

      // …and the detached handler still wrote elevated.
      expect(engine.seen).toHaveLength(1);
      expect((engine.seen[0]!.context as ExecutionContext).isSystem).toBe(true);
    });
  });

  describe("[#24497] a 'user' pin carries the user's grants and peer list, through the request path's resolver", () => {
    /**
     * A recording engine that also answers the reads `resolveUserAuthzGrants`
     * issues: organisation `org_1` holds `usr_operator` and `usr_peer`
     * (`usr_operator`'s own membership read answers that row), and
     * `usr_operator`'s stored `sys_user` row carries {@link STORED_EMAIL}.
     * `failReads` makes every read throw, as an unreadable permission store does.
     */
    function grantsEngine(opts: { failReads?: boolean } = {}) {
      const engine = recordingEngine();
      engine.find = async (object: string, query: any) => {
        engine.seen.push({ method: 'find', context: query?.context, object, where: query?.where });
        if (opts.failReads) throw new Error('permission store unreachable');
        if (object === 'sys_user' && query?.where?.id === 'usr_operator') {
          return [{ id: 'usr_operator', email: STORED_EMAIL }];
        }
        if (object === 'sys_member' && query?.where?.user_id === 'usr_operator') {
          return [{ id: 'm1', user_id: 'usr_operator', organization_id: 'org_1', role: 'member' }];
        }
        if (object === 'sys_member' && query?.where?.organization_id === 'org_1') {
          return [
            { id: 'm1', user_id: 'usr_operator', organization_id: 'org_1', role: 'member' },
            { id: 'm2', user_id: 'usr_peer', organization_id: 'org_1', role: 'member' },
          ];
        }
        return [];
      };
      return engine;
    }

    async function hookWrite(execCtx: ExecutionContext, engine: any, runAs = 'user', logger: any = silentLogger) {
      const wrapped = wrapDeclarativeHook(hookOf(runAs), async (c) => {
        await (c.api as any).object('account').update({ id: 'acct_1', current_grade: 'A' });
      }, { logger });
      await wrapped(makeCtx(execCtx, engine));
      return engine.seen.find((e: { method: string }) => e.method === 'update')!.context as ExecutionContext;
    }

    const reads = (engine: any) => engine.seen.filter((e: { method: string }) => e.method === 'find');

    it('a hand-built { isSystem: true, userId, tenantId } trigger: the pin carries the organisation\'s peers, the user included, and nothing beyond', async () => {
      const engine = grantsEngine();
      const context = await hookWrite({ isSystem: true, userId: 'usr_operator', tenantId: 'org_1' } as ExecutionContext, engine);
      expect(context.isSystem).toBe(false);
      expect([...(context.org_user_ids ?? [])].sort()).toEqual(['usr_operator', 'usr_peer']);
      // Carried no permissions, so it takes the resolved ones (an array, as on a request).
      expect(Array.isArray(context.permissions)).toBe(true);
      expect(Array.isArray(context.positions)).toBe(true);
      // The peer read is scoped to the context's organisation.
      expect(reads(engine).some((r: any) => r.object === 'sys_member' && r.where?.organization_id === 'org_1')).toBe(true);
    });

    it('positions and permission sets already on the context stay VERBATIM; only the peer list is taken', async () => {
      // The approvals writes' shape: `{ isSystem: true, positions: [], permissions: [], userId }` —
      // and a narrowed ceiling a door forwarded is the same case: never re-broadened.
      const engine = grantsEngine();
      const context = await hookWrite({
        isSystem: true, userId: 'usr_operator', tenantId: 'org_1', positions: ['narrow'], permissions: ['ceiling_only'],
      } as ExecutionContext, engine);
      expect(context.positions).toEqual(['narrow']);
      expect(context.permissions).toEqual(['ceiling_only']);
      expect([...(context.org_user_ids ?? [])].sort()).toEqual(['usr_operator', 'usr_peer']);
    });

    it('[ruling 6271152775] carried EMPTY arrays stay verbatim (the member baseline); absent ones resolve the person\'s grants', async () => {
      // One convention for both readers: carried = verbatim even when empty,
      // absent = resolve. A producer that names a person for attribution
      // therefore carries no arrays; an empty carried set may be a ceiling
      // (an OAuth-delegated agent's scope) that resolving would re-broaden.
      // Everything else the seed reads is carried, so only the grants decide
      // whether the resolver runs at all.
      const rest = {
        isSystem: true, userId: 'usr_operator', tenantId: 'org_1',
        org_user_ids: ['usr_operator'], accessible_org_ids: ['org_1'], email: 'operator@example.test',
      };

      const carriedEngine = grantsEngine();
      const carried = await hookWrite({ ...rest, positions: [], permissions: [] } as ExecutionContext, carriedEngine);
      expect(carried.isSystem).toBe(false);
      expect(carried.positions).toEqual([]);
      expect(carried.permissions).toEqual([]);
      expect(reads(carriedEngine)).toEqual([]);

      const absentEngine = grantsEngine();
      const absent = await hookWrite({ ...rest } as ExecutionContext, absentEngine);
      expect(reads(absentEngine).some((r: any) => r.object === 'sys_user_permission_set' && r.where?.user_id === 'usr_operator')).toBe(true);
      expect(Array.isArray(absent.permissions)).toBe(true);
      expect(Array.isArray(absent.positions)).toBe(true);
    });

    it('a context that already carries a peer list (a request-resolved one) resolves NOTHING and keeps its envelope', async () => {
      // A request-resolved context carries the email the request path seeded
      // (`resolveAuthzContext`), so it needs nothing (#24639).
      const engine = grantsEngine();
      const context = await hookWrite({
        ...OPERATOR, org_user_ids: ['usr_operator', 'usr_x'], accessible_org_ids: ['org_1'], email: 'session@example.test',
      } as ExecutionContext, engine);
      expect(reads(engine)).toEqual([]);
      expect(context.accessible_org_ids).toEqual(['org_1']);
      expect(context.org_user_ids).toEqual(['usr_operator', 'usr_x']);
      expect(context.positions).toEqual(OPERATOR.positions);
      expect(context.permissions).toEqual(OPERATOR.permissions);
      expect(context.email).toBe('session@example.test');
    });

    describe('[ADR-0093 D8.1] the pin carries the user\'s membership set, which the organization wall reads under every posture', () => {
      it('a hand-built { isSystem: true, userId, tenantId } trigger: the pin carries the memberships the resolver reads', async () => {
        const context = await hookWrite({ isSystem: true, userId: 'usr_operator', tenantId: 'org_1' } as ExecutionContext, grantsEngine());
        expect(context.accessible_org_ids).toEqual(['org_1']);
      });

      it('a user who holds no membership is pinned with an empty set', async () => {
        const context = await hookWrite({ isSystem: true, userId: 'usr_gone', tenantId: 'org_1' } as ExecutionContext, grantsEngine());
        expect(context.accessible_org_ids).toEqual([]);
      });

      it('a carried set is kept verbatim, an empty one included, and asks the resolver nothing', async () => {
        const engine = grantsEngine();
        const context = await hookWrite({
          ...OPERATOR, org_user_ids: ['usr_operator'], accessible_org_ids: [], email: 'session@example.test',
        } as ExecutionContext, engine);
        expect(reads(engine)).toEqual([]);
        expect(context.accessible_org_ids).toEqual([]);
      });

      it('a context carrying grants, peers and email but no set resolves, and takes the set alone', async () => {
        const context = await hookWrite({
          ...OPERATOR, org_user_ids: ['usr_operator', 'usr_x'], email: 'session@example.test',
        } as ExecutionContext, grantsEngine());
        expect(context.accessible_org_ids).toEqual(['org_1']);
        expect(context.org_user_ids).toEqual(['usr_operator', 'usr_x']);
        expect(context.permissions).toEqual(OPERATOR.permissions);
        expect(context.email).toBe('session@example.test');
      });

      it('a membership the hook could not read is not a current one: the pin carries an empty set', async () => {
        const context = await hookWrite({ isSystem: true, userId: 'usr_operator', tenantId: 'org_1' } as ExecutionContext, grantsEngine({ failReads: true }));
        expect(context.isSystem).toBe(false);
        expect(context.accessible_org_ids).toEqual([]);
      });

      it('a carried set survives a failed resolution of the rest', async () => {
        const context = await hookWrite({
          isSystem: true, userId: 'usr_operator', tenantId: 'org_1', accessible_org_ids: ['org_1'],
        } as ExecutionContext, grantsEngine({ failReads: true }));
        expect(context.accessible_org_ids).toEqual(['org_1']);
      });
    });

    it('a trigger with no organisation: the peer list is the user alone, as an organisation-less request\'s is', async () => {
      const engine = grantsEngine();
      const context = await hookWrite({ isSystem: true, userId: 'usr_operator' } as ExecutionContext, engine);
      expect(context.org_user_ids).toEqual(['usr_operator']);
    });

    it("'system' and 'inherit' resolve nothing, and the user-less refusal does not move", async () => {
      const sys = grantsEngine();
      expect((await hookWrite({ isSystem: true, userId: 'usr_operator', tenantId: 'org_1' } as ExecutionContext, sys, 'system')).isSystem).toBe(true);
      expect(reads(sys)).toEqual([]);

      const inherit = grantsEngine();
      await hookWrite(OPERATOR, inherit, 'inherit');
      expect(reads(inherit)).toEqual([]);

      const userless = grantsEngine();
      const ctx = makeCtx(USERLESS, userless);
      const wrapped = wrapDeclarativeHook(hookOf('user'), async (c) => {
        await (c.api as any).object('account').update({ id: 'acct_1', current_grade: 'A' });
      }, { logger: silentLogger });
      await expect(wrapped(ctx)).rejects.toMatchObject({ code: HOOK_UNSCOPED_DATA_ACCESS_CODE, status: HOOK_UNSCOPED_DATA_ACCESS_STATUS });
      expect(userless.seen).toEqual([]);
    });

    it('the seed is no nameable member of the published face: keyed on a symbol the package entry does not export', () => {
      expect('SEED_USER_GRANTS' in entry).toBe(false);
      expect(Object.getOwnPropertyNames(ScopedContext.prototype)).not.toContain('withUserGrantsSeeded');
      // [#25653] The app-authored hook api's derivation is the other symbol-keyed member, unexported too.
      expect('APP_AUTHORED_HOOK_API' in entry).toBe(false);
      // [#33651] The detached run of an async hook (`unit-detach.ts`) is the third, unexported too.
      expect('DETACHED_HOOK_RUN' in entry).toBe(false);
      // The platform's own system api (`platform-system-api.ts`) is the fourth: its key is not
      // exported, only the reader `platformSystemApi` is.
      expect('PLATFORM_SYSTEM_API' in entry).toBe(false);
      expect(typeof (entry as Record<string, unknown>).platformSystemApi).toBe('function');
      // An action body's own api (`body-owner-api.ts`) is the fifth: its key is not exported,
      // only `apiOfBodyOwner`, which the runtime's body runner calls, is.
      expect('BODY_OWNER_API' in entry).toBe(false);
      expect(typeof (entry as Record<string, unknown>).apiOfBodyOwner).toBe('function');
      expect(Object.getOwnPropertySymbols(ScopedContext.prototype)).toHaveLength(5);
    });

    it('a resolver failure keeps the UNSEEDED pin — narrower, never elevated — and says so once at warn', async () => {
      const engine = grantsEngine({ failReads: true });
      const warns: unknown[][] = [];
      const logger = { ...silentLogger, warn: (...a: unknown[]) => { warns.push(a); } };
      const context = await hookWrite({ isSystem: true, userId: 'usr_operator', tenantId: 'org_1' } as ExecutionContext, engine, 'user', logger);
      expect(context.isSystem).toBe(false);
      expect(context.org_user_ids).toBeUndefined();
      expect(warns).toHaveLength(1);
      // The variables whose policies drop out are named (#24639 adds the email).
      expect(String(warns[0]![0])).toMatch(/current_user\.org_user_ids/);
      expect(String(warns[0]![0])).toMatch(/current_user\.email/);
    });

    describe("[#24639] the pin carries the user's email too, so a current_user.email row policy matches", () => {
      it("a hand-built { isSystem: true, userId, tenantId } trigger: the pin carries the email the user's sys_user row stores", async () => {
        const engine = grantsEngine();
        const context = await hookWrite({ isSystem: true, userId: 'usr_operator', tenantId: 'org_1' } as ExecutionContext, engine);
        expect(context.isSystem).toBe(false);
        expect(context.email).toBe(STORED_EMAIL);
        // The email rides the resolution the grants already make: ONE read of the user row.
        expect(reads(engine).filter((r: any) => r.object === 'sys_user')).toHaveLength(1);
      });

      it('an email the context already carries is kept VERBATIM, never overwritten by the stored one', async () => {
        const engine = grantsEngine();
        const context = await hookWrite({
          isSystem: true, userId: 'usr_operator', tenantId: 'org_1', email: 'carried@example.test',
        } as ExecutionContext, engine);
        expect(context.email).toBe('carried@example.test');
        // It still needed its grants and peers, and took them.
        expect([...(context.org_user_ids ?? [])].sort()).toEqual(['usr_operator', 'usr_peer']);
      });

      it('a context that carries positions, permission sets and a peer list but NO email is not returned early: it takes the email, and only the email', async () => {
        const engine = grantsEngine();
        const context = await hookWrite({
          ...OPERATOR, isSystem: true, org_user_ids: ['usr_operator', 'usr_x'],
        } as ExecutionContext, engine);
        expect(context.email).toBe(STORED_EMAIL);
        expect(context.org_user_ids).toEqual(['usr_operator', 'usr_x']);
        expect(context.positions).toEqual(OPERATOR.positions);
        expect(context.permissions).toEqual(OPERATOR.permissions);
      });

      it('a context with no userId is returned untouched: nothing to seed, nothing read', async () => {
        const engine = grantsEngine();
        const api = new ScopedContext({ isSystem: false, tenantId: 'org_1' } as ExecutionContext, engine);
        expect(await api[SEED_USER_GRANTS]()).toBe(api);
        expect(reads(engine)).toEqual([]);
      });
    });
  });

  it('a runAs value outside the enum is refused LOUDLY at bind time, never silently ignored', () => {
    // Declared ≠ enforced is the defect this key exists to end, so a hook that
    // reached the engine without going through `HookSchema` cannot declare an
    // identity the engine then drops on the floor.
    expect(() => wrapDeclarativeHook(hookOf('elevated'), async () => {}, { logger: silentLogger }))
      .toThrow(/not one of 'system' \| 'user' \| 'inherit'/);
  });
});

// ---------------------------------------------------------------------------
// Layer 2 — a real ObjectQL dispatch, read at the middleware seam.
// ---------------------------------------------------------------------------

const FIELDS = {
  id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
  name: { name: 'name', label: 'Name', type: 'text' as const },
  current_grade: { name: 'current_grade', label: 'Grade', type: 'text' as const },
};
const accountObject = { name: 'runas_account', label: 'Account', fields: FIELDS };
const ratingObject = { name: 'runas_rating', label: 'Rating', fields: FIELDS };

function stubDriver() {
  const store = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => { if (!store.has(o)) store.set(o, new Map()); return store.get(o)!; };
  let nextId = 0;
  const d: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; }, async syncSchema() {},
    async find(o: string) { return Array.from(storeFor(o).values()); },
    async findOne(o: string, ast: any) {
      for (const r of storeFor(o).values()) if (!ast?.where?.id || r.id === ast.where.id) return r;
      return null;
    },
    async create(o: string, data: Record<string, unknown>) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row = { ...data, id }; storeFor(o).set(id, row); return row;
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(o); const cur = s.get(id) ?? { id };
      const u = { ...cur, ...data, id }; s.set(id, u); return u;
    },
    async upsert(o: string, data: any) { return data.id ? this.update(o, data.id, data) : this.create(o, data); },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string) { return storeFor(o).size; },
    async bulkCreate(o: string, rows: any[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async updateMany() { return 0; }, async deleteMany() { return 0; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return d;
}

/**
 * A real dispatch: inserting a `runas_rating` fires a hook that writes the
 * computed column on `runas_account` through `ctx.api`. Every context that
 * reaches the middleware chain is recorded, per object — which is where
 * `plugin-security` reads the flag its short-circuit keys on.
 */
async function bootReal(runAs: string | undefined) {
  const engine = new ObjectQL();
  engine.registerDriver(stubDriver(), true);
  await engine.init();
  engine.registry.registerObject(accountObject as any);
  engine.registry.registerObject(ratingObject as any);

  const contexts: Record<string, any[]> = { runas_account: [], runas_rating: [] };
  engine.registerMiddleware(async (opCtx: any, next: any) => {
    (contexts[opCtx.object] ??= []).push(opCtx.context);
    return next();
  });

  const hook = {
    name: 'stamp_account_grade',
    object: 'runas_rating',
    events: ['afterInsert'],
    priority: 100,
    ...(runAs === undefined ? {} : { runAs }),
    handler: async (ctx: any) => {
      await ctx.api.object('runas_account').update({ id: 'acct_1', current_grade: 'A' });
    },
  } as unknown as Hook;
  bindHooksToEngine(engine, [hook], { packageId: 'app:test', logger: silentLogger });

  // The row the hook maintains has to exist: the engine's write-not-found gate
  // refuses an update to a missing id, and that refusal would read exactly like
  // a `runAs` failure. Seeded elevated, then the recording is cleared so every
  // context read below belongs to the dispatch under test.
  await engine.insert('runas_account', { id: 'acct_1', name: 'Acme' }, { context: { isSystem: true } as any });
  contexts.runas_account.length = 0;
  contexts.runas_rating.length = 0;
  return { engine, contexts };
}

describe('#14010 Hook.runAs — through a real ObjectQL dispatch', () => {
  it("'system' reaches the middleware seam elevated, while the TRIGGERING write does not (scope fence)", async () => {
    const { engine, contexts } = await bootReal('system');

    await engine.insert('runas_rating', { name: 'r1' }, { context: OPERATOR });

    // The hook's own write — elevated, and attributed.
    const hookWrite = contexts.runas_account[0];
    expect(hookWrite?.isSystem).toBe(true);
    expect(hookWrite?.userId).toBe('usr_operator');

    // Ruling item 5: the fence. The write that FIRED the hook keeps its own
    // context — `runAs` elevates the hook's api, never the triggering
    // operation, so the readonly strip, the field-level check and the RLS
    // filter on that operation are exactly what they were.
    const triggering = contexts.runas_rating[0];
    expect(triggering?.isSystem).toBe(false);
    expect(triggering?.userId).toBe('usr_operator');
  });

  it("'inherit' presents the triggering context unchanged — the pre-runAs behaviour, measured", async () => {
    const { engine, contexts } = await bootReal('inherit');
    await engine.insert('runas_rating', { name: 'r1' }, { context: OPERATOR });
    expect(contexts.runas_account[0]?.isSystem).toBe(false);
    expect(contexts.runas_account[0]?.userId).toBe('usr_operator');
  });

  it('an UNDECLARED hook is byte-identical to `inherit` — the zero-migration claim', async () => {
    const declared = await bootReal('inherit');
    await declared.engine.insert('runas_rating', { name: 'r1' }, { context: OPERATOR });
    const absent = await bootReal(undefined);
    await absent.engine.insert('runas_rating', { name: 'r1' }, { context: OPERATOR });
    expect(absent.contexts.runas_account[0]).toEqual(declared.contexts.runas_account[0]);
  });

  it("'user' with a user-less trigger refuses the hook's write, and the trigger keeps its own context", async () => {
    const { engine, contexts } = await bootReal('user');

    await expect(engine.insert('runas_rating', { name: 'r1' }, { context: USERLESS }))
      .rejects.toMatchObject({ code: HOOK_UNSCOPED_DATA_ACCESS_CODE, status: HOOK_UNSCOPED_DATA_ACCESS_STATUS });

    // Nothing ran unscoped: no account write reached the chain at all.
    expect(contexts.runas_account).toEqual([]);
    expect(contexts.runas_rating[0]?.isSystem).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// [#25653] An app-authored hook (bound through the binder) carries its
// provenance: an inherited system context and its `sudo()` get the
// app-automation mark. A platform wrap (no `appAuthored`) is unchanged.
// ---------------------------------------------------------------------------

describe('#25653 an app-authored hook\'s elevation carries the app-automation mark', () => {
  const SYSTEM_TRIGGER = { isSystem: true, tenantId: 'org_1' } as ExecutionContext;

  /** The context of the hook's insert, made through `pick(api)`. */
  async function hookInsert(execCtx: ExecutionContext, opts: { appAuthored?: boolean; runAs?: unknown }, pick: (api: any) => any = (a) => a) {
    const engine = recordingEngine();
    const wrapped = wrapDeclarativeHook(hookOf(opts.runAs), async (c) => {
      await pick(c.api).object('sys_member').insert({ id: 'm1' });
    }, { logger: silentLogger, appAuthored: opts.appAuthored });
    await wrapped(makeCtx(execCtx, engine));
    return engine.seen.find((e: { method: string }) => e.method === 'insert')!.context;
  }

  it('an inherited system context is marked; a run\'s context and a user\'s are not', async () => {
    expect(appAutomationElevationOf(await hookInsert(SYSTEM_TRIGGER, { appAuthored: true }))).toBe('hook');
    expect(appAutomationElevationOf(await hookInsert({ ...SYSTEM_TRIGGER, flowRunId: 'run_1' } as ExecutionContext, { appAuthored: true }))).toBeUndefined();
    expect(appAutomationElevationOf(await hookInsert(OPERATOR, { appAuthored: true }))).toBeUndefined();
  });

  it('its sudo() is marked, under every runAs', async () => {
    for (const runAs of [undefined, 'user', 'system']) {
      const context = await hookInsert(OPERATOR, { appAuthored: true, runAs }, (a) => a.sudo());
      expect(context.isSystem).toBe(true);
      expect(appAutomationElevationOf(context)).toBe('hook');
    }
  });

  it('a platform wrap (no appAuthored) keeps the api by reference, and neither its inherited context nor its sudo() is marked', async () => {
    const engine = recordingEngine();
    const ctx = makeCtx(OPERATOR, engine);
    const original = ctx.api;
    let seenApi: unknown;
    await wrapDeclarativeHook(hookOf(undefined), async (c) => { seenApi = c.api; }, { logger: silentLogger })(ctx);
    expect(seenApi).toBe(original);
    expect(appAutomationElevationOf(await hookInsert(SYSTEM_TRIGGER, {}))).toBeUndefined();
    expect(appAutomationElevationOf(await hookInsert(OPERATOR, {}, (a) => a.sudo()))).toBeUndefined();
  });

  it('the binder binds every hook as app-authored', async () => {
    const engine = new ObjectQL();
    const seen: unknown[] = [];
    bindHooksToEngine(engine, [{ ...hookOf(undefined), handler: async (c: HookContext) => { seen.push(c.api); } } as any], { packageId: 'qa' });
    const hook = (engine as any).hooks.get('afterInsert')?.[0];
    const ctx = makeCtx(SYSTEM_TRIGGER, recordingEngine());
    await hook.handler(ctx);
    expect(seen[0]).not.toBe(ctx.api);
    expect(appAutomationElevationOf((seen[0] as any).executionContext)).toBe('hook');
  });
});

// ---------------------------------------------------------------------------
// [#35052] The platform's own system api over a hook's api: elevated as
// sudo() elevates, without the automation's provenance (the mark, the run).
// ---------------------------------------------------------------------------

describe('[ADR-0117] the record that fired an app-authored hook', () => {
  const contract = { id: 'c1', owning_company_id: 'east' };
  it.each([
    ['afterInsert', { input: { data: {} }, result: contract }, { object: 'contract', id: 'c1' }],
    ['beforeUpdate', { input: { id: 'c1', data: {} }, previous: contract }, { object: 'contract', id: 'c1' }],
    ['afterUpdate', { input: { data: {} }, previous: { ...contract, id: 7 } }, { object: 'contract', id: '7' }],
    ['beforeDelete', { input: { id: 'c1' }, previous: contract }, { object: 'contract', id: 'c1' }],
    ['afterDelete', { input: { id: 'c1' }, previous: contract }, { object: 'contract', id: 'c1', deletedCompany: 'east' }],
    ['afterDelete', { input: { id: 'c1' } }, { object: 'contract', id: 'c1' }],
  ])('%s: %j', (event, ctx, expected) => {
    expect(recordFiringHook({ object: 'contract', event, ...ctx } as unknown as HookContext)).toEqual(expected);
  });

  it.each([
    ['beforeInsert', { input: { data: { id: 'chosen' } } }],
    ['afterFind', { input: { id: 'c1' }, result: contract }],
    ['afterUpdate', { input: { data: {} } }],
  ])('none for %s: %j', (event, ctx) => {
    expect(recordFiringHook({ object: 'contract', event, ...ctx } as unknown as HookContext)).toBeUndefined();
  });

  /** The context `event` is dispatched with, after an earlier hook left `shape` on it. */
  const reshaped = (event: string, stored: Record<string, unknown>, shape: Record<string, unknown>) => {
    const ctx = { object: 'contract', event, input: { id: 'c1', data: {} }, ...stored } as unknown as HookContext;
    keepStoredHookRow(event, ctx);
    return Object.assign(ctx, shape);
  };
  it.each([
    ['afterInsert', { input: { data: {} }, result: contract }, { result: { ok: true } }, { object: 'contract', id: 'c1' }],
    ['afterInsert', { input: { data: {} }, result: contract }, { result: null }, { object: 'contract', id: 'c1' }],
    ['afterUpdate', { result: contract, previous: contract }, { input: { id: 'c2' }, result: { id: 'c2' }, previous: { id: 'c2' } }, { object: 'contract', id: 'c1' }],
    ['beforeUpdate', { previous: contract }, { input: { id: 'c2' }, previous: { id: 'c2' } }, { object: 'contract', id: 'c1' }],
    ['afterDelete', { result: true, previous: contract }, { previous: { id: 'c1', owning_company_id: 'south' } }, { object: 'contract', id: 'c1', deletedCompany: 'east' }],
  ])('%s: the record as stored, not what an earlier hook left on the context (%#)', (event, stored, shape, expected) => {
    expect(recordFiringHook(reshaped(event, stored, shape))).toEqual(expected);
  });

  describe('with `batch: true`', () => {
    const row = (id: string) => ({ object: 'contract', event: 'afterInsert', input: { data: {} }, result: { id } }) as unknown as HookContext;
    it('the record of a batch of one', () => {
      expect(recordFiringHook(openBatchContext('afterInsert', [row('c1')]))).toEqual({ object: 'contract', id: 'c1' });
    });
    it('none for a batch of more, nor before the insert', () => {
      expect(recordFiringHook(openBatchContext('afterInsert', [row('c1'), row('c2')]))).toBeUndefined();
      expect(recordFiringHook(openBatchContext('beforeInsert', [row('c1')]))).toBeUndefined();
    });
  });
});

describe("the platform's own system api carries no app-automation provenance", () => {
  /** The context of an insert made through `pick(ctx.api)` on a hook handed `execCtx`. */
  async function insertThrough(execCtx: ExecutionContext, pick: (api: any) => any) {
    const engine = recordingEngine();
    await pick(makeCtx(execCtx, engine).api).object('sys_activity').insert({ id: 'a1' });
    return engine.seen.find((e: { method: string }) => e.method === 'insert')!.context;
  }
  const transaction = { trx: 1 };
  const ACTION = markAppAutomationElevation({ ...OPERATOR, isSystem: true, transaction }, 'action') as ExecutionContext;
  const RUN = { ...OPERATOR, flowRunId: 'run_1', transaction } as ExecutionContext;

  it('is elevated, and keeps every key of the write but the mark and the run', async () => {
    for (const execCtx of [ACTION, RUN]) {
      const context = await insertThrough(execCtx, (a) => platformSystemApi(a));
      expect(context.isSystem).toBe(true);
      expect(appAutomationElevationOf(context)).toBeUndefined();
      expect(context.flowRunId).toBeUndefined();
      expect(context).toMatchObject({ userId: OPERATOR.userId, tenantId: OPERATOR.tenantId, permissions: OPERATOR.permissions });
      expect(context.transaction).toBe(transaction);
    }
  });

  it("CONTROL: the same api's sudo() keeps both", async () => {
    expect(appAutomationElevationOf(await insertThrough(ACTION, (a) => a.sudo()))).toBe('action');
    expect((await insertThrough(RUN, (a) => a.sudo())).flowRunId).toBe('run_1');
  });

  it("on an app-authored hook's api it is that api's sudo(): the mark, and the run, stay", async () => {
    /** The context of an insert made through `pick(c.api)` inside an app-authored hook handed `execCtx`. */
    async function appAuthoredInsertThrough(execCtx: ExecutionContext, pick: (api: any) => any) {
      const engine = recordingEngine();
      await wrapDeclarativeHook(hookOf(undefined), async (c) => {
        await pick(c.api).object('sys_activity').insert({ id: 'a1' });
      }, { logger: silentLogger, appAuthored: true })(makeCtx(execCtx, engine));
      return engine.seen.find((e: { method: string }) => e.method === 'insert')!.context;
    }
    for (const [execCtx, mark, run] of [[OPERATOR, 'hook', undefined], [ACTION, 'action', undefined], [RUN, 'hook', 'run_1']] as const) {
      const context = await appAuthoredInsertThrough(execCtx, (a) => platformSystemApi(a));
      const control = await appAuthoredInsertThrough(execCtx, (a) => a.sudo());
      expect(context.isSystem).toBe(true);
      expect(appAutomationElevationOf(context)).toBe(mark);
      expect(context.flowRunId).toBe(run);
      expect(appAutomationElevationOf(control)).toBe(mark);
      expect(control.flowRunId).toBe(run);
    }
  });

  it('answers nothing for an api this engine did not build', () => {
    expect(platformSystemApi({ sudo: () => ({}) })).toBeUndefined();
    expect(platformSystemApi(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// [Ruling record 8013726162] Whose body writes: a hook's api and an action
// body's carry their OWN owner, whatever the context that set them off carried.
// ---------------------------------------------------------------------------

describe("an app-authored body's api carries the body's own owner", () => {
  const A = shippedByPackage('com.example.a')!;
  const B = shippedByPackage('com.example.b')!;
  /** The write that fires the hook: an action body of package B. */
  const BY_B = withAppAutomationOwner(markAppAutomationElevation({ ...OPERATOR, isSystem: true }, 'action'), B) as ExecutionContext;
  const insertedAs = async (api: any, engine: any): Promise<AppAutomationOwner | undefined> => {
    await api.object('ledger').insert({ id: 'l1' });
    return appAutomationOwnerOf(engine.seen.at(-1)!.context);
  };

  /** Bind `hook` as the binder does, under `handlerOwner`, fire it by B's write, and answer the owners its writes carried. */
  async function firedByB(hook: Hook, handlerOwner: string | undefined): Promise<Array<AppAutomationOwner | undefined>> {
    const engine = recordingEngine();
    const bound: Array<(c: HookContext) => Promise<void>> = [];
    engine.registerHook = (_event: string, handler: (c: HookContext) => Promise<void>) => { bound.push(handler); };
    const owners: Array<AppAutomationOwner | undefined> = [];
    const handler = async (c: HookContext) => {
      const api = c.api as any;
      owners.push(await insertedAs(api, engine), await insertedAs(api.sudo(), engine));
    };
    bindHooksToEngine(engine, [withAppAutomationOwner({ ...hook, handler } as unknown as Hook, appAutomationOwnerOf(hook))], {
      packageId: handlerOwner, logger: silentLogger,
    } as never);
    expect(bound).toHaveLength(1);
    await bound[0]!(makeCtx(BY_B, engine));
    return owners;
  }

  it.each(['system', 'inherit', undefined])("runAs %s: a package's hook is that package's, on its api and its sudo()", async (runAs) => {
    expect(await firedByB(hookOf(runAs), 'app:com.example.a')).toEqual([A, A]);
  });

  it("a stored hook is what its row says, and a package's binding outranks a stamp on the definition", async () => {
    const stored = storedInEnvironment('com.example.a');
    expect(await firedByB(withAppAutomationOwner(hookOf('system'), stored), 'metadata-service')).toEqual([stored, stored]);
    expect(await firedByB(withAppAutomationOwner(hookOf('system'), B), 'app:com.example.a')).toEqual([A, A]);
  });

  it("a hook whose package is not established carries no owner, not its caller's", async () => {
    for (const handlerOwner of ['metadata-service', undefined]) {
      expect(await firedByB(hookOf('system'), handlerOwner)).toEqual([undefined, undefined]);
    }
  });

  it("an action body's api is re-stamped with the body's owner, or with none", async () => {
    const engine = recordingEngine();
    const { api } = makeCtx(BY_B, engine);
    expect(await insertedAs(apiOfBodyOwner(api, A), engine)).toBe(A);
    expect(await insertedAs((apiOfBodyOwner(api, A) as any).sudo(), engine)).toBe(A);
    expect(await insertedAs(apiOfBodyOwner(api, undefined), engine)).toBeUndefined();
    expect(appAutomationElevationOf(engine.seen.at(-1)!.context)).toBe('action');
    // The api the door built is left as it was.
    expect(await insertedAs(api, engine)).toBe(B);

    const foreign = { object: () => ({}) };
    expect(apiOfBodyOwner(foreign, A)).toBe(foreign);
    expect(apiOfBodyOwner(undefined, A)).toBeUndefined();
  });
});
