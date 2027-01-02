// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: a fresh real ObjectQL engine per case, 131 cases that each attempt a governed write and read the store back as unmoved, so no boot can be shared; 6.7 s in a local run on a shared box; slowest CI reading 10.2 s (scheduled full-battery run 41255489006, Test Core shard log) x 1.25, rounded up

/**
 * [#25653, the #25251 principle for the whole family] App-authored automation
 * does not use its system elevation to write the four identity-assignment
 * objects — a hook that runs as system and an action body, as well as a flow.
 *
 * A `runAs: 'system'` hook's `ctx.api` and an action body's `ctx.api` /
 * `ctx.engine` write under `isSystem` with no `flowRunId`, so the refusal
 * #25251 put ahead of the security middleware's `isSystem` short-circuit did
 * not see them. Each now carries the app-automation elevation mark
 * (`@objectstack/core`), set where the elevation is derived — the hook's
 * `runAs` derivation (`ScopedContext.withRunAs`, objectql) and the action
 * body's execution-context builder (`buildActionExecutionContext`) — and the
 * one predicate (`flow-system-identity-write-refusal.ts`, plugin-security)
 * reads it.
 *
 * ## The contract, per path
 *
 *  - a `runAs: 'system'` hook, as a sandboxed body and as an in-process
 *    handler, fired by an ordinary user's write: every governed write it makes
 *    to each of the four objects is refused with `PERMISSION_DENIED` (403) and
 *    the prescription, and the store does not move;
 *  - an action body (`type: 'script'`, L2), through `ctx.api` and through
 *    `ctx.engine`: the same;
 *  - the same hook under `runAs: 'user'`: not judged by the refusal — the
 *    ordinary gates judge the user it acts for, and refuse a plain member;
 *  - platform code's `sudo()` and a platform writer's own system context: the writes land,
 *    because neither carries the mark (`sudo()` never sets it).
 *
 * The second slice closes the inherited path: a hook bound through the hook
 * binder (app-authored) that declares no `runAs` and runs under a system
 * context, its in-process `ctx.api.sudo()`, and an action it reaches through
 * `ctx.api.object(x).execute(y)` are refused the same way. A hook registered in
 * code, with no metadata binding (platform), keeps writing the four.
 *
 * The system flow's own refusal is pinned, unchanged, beside the predicate
 * (`flow-system-identity-write-refusal.test.ts`, plugin-security).
 *
 * A scheduled job follows the same write rules as the app's other code: what an
 * app's job writes is judged as app automation. Its cases go through the
 * binder every door schedules jobs with (`scheduleAppArtifactJobs`) and the
 * real `DbJobAdapter`, for a `body` and for a `handler`, run by the clock and
 * started by hand.
 *
 * Real `ObjectQL`, a real SQL driver, the real `SecurityPlugin` middleware and
 * the real QuickJS runner; the store is read back past the middleware.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
// Paid at collection: the action path reaches a dynamic import of this package inside a clocked case.
import '@objectstack/metadata';
import { ObjectQL, bindHooksToEngine, platformSystemApi, wrapDeclarativeHook } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { APP_AUTOMATION_ELEVATIONS, appAutomationElevationOf, runImport, type AppAutomationElevation } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysJob, SysJobRun } from '@objectstack/platform-objects/audit';
import { DbJobAdapter } from '@objectstack/service-job';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { hookBodyRunnerFactory, actionBodyRunnerFactory } from './sandbox/body-runner.js';
import { QuickJSScriptRunner } from './sandbox/quickjs-runner.js';
import { buildActionApi, buildActionEngineFacade, buildActionExecutionContext } from './action-execution.js';
import { scheduleAppArtifactJobs } from './app-artifact-handlers.js';
import type { JobHandlerContext } from './job-handler-context.js';
import type { ScriptOrigin } from './sandbox/script-runner.js';
import { withScheduledWorkOn } from './scheduled-work.test-support.js';

const pk = { name: 'id', type: 'text' as const, primaryKey: true };
const text = (name: string) => ({ name, type: 'text' as const });
/** A minimal stand-in for an object this package does not ship. */
const inline = (name: string, fields: string[], extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  fields: { id: pk, ...Object.fromEntries(fields.map((f) => [f, text(f)])) },
  ...extra,
});

/** The triggering user's baseline: their own object, nothing of the four. */
const MEMBER = PermissionSetSchema.parse({
  name: 'qa_member',
  objects: { qa_note: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});

/** An ordinary user, unelevated. Its membership set rides the envelope as every transport's does (`assembleExecutionContext`). */
const PLAIN = {
  userId: 'usr_plain',
  tenantId: 'org_default',
  accessible_org_ids: ['org_default'],
  positions: [],
  permissions: ['qa_member'],
  isSystem: false,
};

/** A platform writer's own system context: no run, no mark (the single-tenancy posture wants its organization). */
const PLATFORM = { isSystem: true, tenantId: 'org_default' };

/** A row of each of the four objects. */
const ROWS: Record<string, (id: string) => Record<string, unknown>> = {
  sys_user_position: (id) => ({ id, user_id: 'usr_target', position: 'qa_rep', business_unit_id: 'bu_east' }),
  sys_user_permission_set: (id) => ({ id, user_id: 'usr_target', permission_set: 'qa_plain' }),
  sys_invitation: (id) => ({ id, email: `${id}@example.test`, role: 'member', status: 'pending', inviter_id: 'usr_plain' }),
  sys_member: (id) => ({ id, user_id: 'usr_target', organization_id: 'org_default', role: 'member' }),
};

/** The column an update changes on each object. */
const EDITS: Record<string, Record<string, unknown>> = {
  sys_user_position: { business_unit_id: 'bu_hq' },
  sys_user_permission_set: { permission_set: 'qa_other' },
  sys_invitation: { role: 'admin' },
  sys_member: { role: 'admin' },
};

const OBJECTS = Object.keys(ROWS);
const VERBS = ['insert', 'update', 'delete'] as const;

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(extraObjects: unknown[] = []): Promise<ObjectQL> {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const engine = new ObjectQL({ logger } as never);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.app-automation-identity-write-refusal',
    name: 'app automation identity write refusal',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      inline('sys_user', ['name'], { managedBy: 'better-auth' }),
      inline('sys_organization', ['name'], { managedBy: 'better-auth' }),
      inline('sys_member', ['user_id', 'organization_id', 'role'], { managedBy: 'better-auth' }),
      inline('sys_invitation', ['email', 'role', 'status', 'inviter_id', 'organization_id'], { managedBy: 'better-auth' }),
      inline('sys_user_position', ['user_id', 'position', 'business_unit_id', 'granted_by']),
      inline('sys_user_permission_set', ['user_id', 'permission_set', 'granted_by']),
      inline('qa_note', ['title', 'organization_id', 'owner_id']),
      // Two append-only stand-ins, named for the audit ledger and the activity feed.
      inline('sys_audit_log', ['action', 'object_name'], { managedBy: 'append-only', systemFields: { tenant: false } }),
      inline('sys_activity', ['type', 'summary'], { managedBy: 'append-only', systemFields: { tenant: false } }),
      ...extraObjects,
    ],
  } as never);
  await engine.syncSchemas();
  engines.push(engine);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      // The catalog reads a set by name (ADR-0150 D3): served from the same list.
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER],
    },
  };
  const ctx = {
    logger,
    registerService: vi.fn(),
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'qa_member' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  engine.setDefaultBodyRunner(hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'qa' }));
  return engine;
}

/** Seed one row of `object` past the middleware: setup is not the subject. */
async function seed(engine: ObjectQL, object: string): Promise<Record<string, unknown>> {
  await engine.insert(object, ROWS[object]('seeded'), { context: { ...PLATFORM } } as never);
  return (await stored(engine, object, 'seeded'))!;
}

/** The stored row, read past the middleware; `null` when there is none. */
async function stored(engine: ObjectQL, object: string, id: string): Promise<Record<string, unknown> | null> {
  return ((await engine.findOne(object, { where: { id }, context: { isSystem: true } } as never)) as any) ?? null;
}

/** The refusal a write met, or `null` when it landed. */
async function refusal(write: () => Promise<unknown>): Promise<any> {
  try {
    await write();
    return null;
  } catch (e) {
    return e;
  }
}

/**
 * The refusal, as the caller of the triggering write or of the action meets
 * it. A hook's refusal reaches the caller through the hook's own error relay,
 * so the code is read from the error itself or, when the relay wraps, from its
 * `cause` chain.
 */
function rootRefusal(err: any): any {
  let e = err;
  for (let i = 0; e && i < 5; i++) {
    if (e.code === 'PERMISSION_DENIED') return e;
    e = e.cause;
  }
  return err;
}

function expectRefused(err: any, object: string, operation: string, source: 'hook' | 'action'): void {
  expect(err, `${operation} on ${object} from the ${source} was not refused`).not.toBe(null);
  const root = rootRefusal(err);
  expect(root.code).toBe('PERMISSION_DENIED');
  expect(root.statusCode ?? root.status).toBe(403);
  expect(String(err.message)).toMatch(
    source === 'hook' ? /a hook that runs as system/ : /an action body \(an action body runs as system\)/,
  );
  if (object === 'sys_user_position' || object === 'sys_user_permission_set') {
    expect(String(err.message)).toMatch(source === 'hook' ? /Set the hook's runAs to 'user'/ : /a flow whose runAs is 'user'/);
  } else {
    expect(String(err.message)).toMatch(/organization endpoints/);
  }
}

/** The source of a body that performs `verb` on the seeded (or a new) row of `object`. */
function bodySource(object: string, verb: (typeof VERBS)[number]): string {
  const repo = `ctx.api.object(${JSON.stringify(object)})`;
  if (verb === 'insert') return `await ${repo}.insert(${JSON.stringify(ROWS[object]('born'))});`;
  if (verb === 'update') return `await ${repo}.update(${JSON.stringify(EDITS[object])}, { where: { id: 'seeded' } });`;
  return `await ${repo}.delete({ where: { id: 'seeded' } });`;
}

/** Bind a hook on `qa_note` after-insert, fire it by the plain user's own write, return the refusal. */
async function fireHook(
  engine: ObjectQL,
  runAs: 'system' | 'user',
  object: string,
  verb: (typeof VERBS)[number],
  surface: 'body' | 'handler',
): Promise<any> {
  const hook: Record<string, unknown> = { name: 'qa_identity_hook', object: 'qa_note', events: ['afterInsert'], runAs };
  if (surface === 'body') {
    hook.body = { language: 'js', source: bodySource(object, verb), capabilities: ['api.read', 'api.write'] };
  } else {
    hook.handler = async (hctx: any) => {
      const repo = hctx.api.object(object);
      if (verb === 'insert') await repo.insert(ROWS[object]('born'));
      else if (verb === 'update') await repo.update(EDITS[object], { where: { id: 'seeded' } });
      else await repo.delete({ where: { id: 'seeded' } });
    };
  }
  bindHooksToEngine(engine, [hook as any], { packageId: 'qa' });
  return refusal(() => engine.insert('qa_note', { id: 'note_1', title: 'Note' }, { context: { ...PLAIN } } as never));
}

/** Invoke an action body as an action door does: `ctx.api`, `ctx.engine` and `executionContext` from the caller's envelope. */
async function runAction(engine: ObjectQL, source: string): Promise<any> {
  const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'qa' })({
    name: 'qa_identity_action',
    object: 'qa_note',
    type: 'script',
    body: { language: 'js', source, capabilities: ['api.read', 'api.write'] },
  });
  engine.registerAction('qa_note', 'qa_identity_action', handler!);
  const ec = { ...PLAIN };
  return refusal(() =>
    engine.executeAction('qa_note', 'qa_identity_action', {
      api: buildActionApi({} as never, engine, ec),
      engine: buildActionEngineFacade({} as never, engine, ec),
      executionContext: buildActionExecutionContext(ec),
      params: { objectName: 'qa_note' },
    }),
  );
}

describe("a runAs:'system' hook fired by an ordinary user's write: governed writes to the four objects are refused", () => {
  for (const surface of ['body', 'handler'] as const) {
    for (const object of OBJECTS) {
      for (const verb of VERBS) {
        it(`${surface}: ${verb} on ${object} is refused and the store does not move`, async () => {
          const engine = await boot();
          const before = await seed(engine, object);

          expectRefused(await fireHook(engine, 'system', object, verb, surface), object, verb, 'hook');

          expect(await stored(engine, object, 'seeded')).toEqual(before);
          expect(await stored(engine, object, 'born')).toBe(null);
          // The hook aborted the triggering write too (`onError: 'abort'`).
          expect(await stored(engine, 'qa_note', 'note_1')).toBe(null);
        }, 30000);
      }
    }
  }

  it('the same hook still writes every other object', async () => {
    const engine = await boot();
    bindHooksToEngine(engine, [{
      name: 'qa_other_hook', object: 'qa_note', events: ['afterInsert'], runAs: 'system',
      body: {
        language: 'js',
        source: `await ctx.api.object('qa_note').update({ title: 'stamped' }, { where: { id: 'note_1' } });`,
        capabilities: ['api.read', 'api.write'],
      },
    } as any], { packageId: 'qa' });
    await engine.insert('qa_note', { id: 'note_1', title: 'Note' }, { context: { ...PLAIN } } as never);
    expect(await stored(engine, 'qa_note', 'note_1')).toMatchObject({ title: 'stamped' });
  }, 30000);
});

describe('an action body: governed writes to the four objects are refused', () => {
  for (const object of OBJECTS) {
    for (const verb of VERBS) {
      it(`ctx.api: ${verb} on ${object} is refused and the store does not move`, async () => {
        const engine = await boot();
        const before = await seed(engine, object);

        expectRefused(await runAction(engine, `${bodySource(object, verb)} return 1;`), object, verb, 'action');

        expect(await stored(engine, object, 'seeded')).toEqual(before);
        expect(await stored(engine, object, 'born')).toBe(null);
      }, 30000);
    }

    it(`ctx.engine: insert, update and delete on ${object} are refused and the store does not move`, async () => {
      const engine = await boot();
      const before = await seed(engine, object);
      const facade = buildActionEngineFacade({} as never, engine, { ...PLAIN });

      expectRefused(await refusal(() => facade.insert(object, ROWS[object]('born'))), object, 'insert', 'action');
      expectRefused(await refusal(() => facade.update(object, 'seeded', EDITS[object])), object, 'update', 'action');
      expectRefused(await refusal(() => facade.delete(object, 'seeded')), object, 'delete', 'action');

      expect(await stored(engine, object, 'seeded')).toEqual(before);
      expect(await stored(engine, object, 'born')).toBe(null);
    }, 30000);
  }

  it('the same body still reads the four objects and writes every other object', async () => {
    const engine = await boot();
    for (const object of OBJECTS) await seed(engine, object);
    const err = await runAction(
      engine,
      `const seen = [];
       for (const o of ${JSON.stringify(OBJECTS)}) seen.push((await ctx.api.object(o).find({ where: { id: 'seeded' } })).length);
       await ctx.api.object('qa_note').insert({ id: 'note_2', title: String(seen.join(',')) });
       return 1;`,
    );
    expect(err).toBe(null);
    expect(await stored(engine, 'qa_note', 'note_2')).toMatchObject({ title: '1,1,1,1' });
  }, 30000);
});

describe("CONTROL: the same hook under runAs:'user' takes the ordinary gates", () => {
  for (const object of OBJECTS) {
    it(`${object}: the plain member's insert is refused by the ordinary gates, not by the elevation refusal`, async () => {
      const engine = await boot();
      const err = await fireHook(engine, 'user', object, 'insert', 'body');
      expect(err, `the plain member's ${object} insert landed`).not.toBe(null);
      expect(rootRefusal(err).code).toBe('PERMISSION_DENIED');
      expect(String(err.message)).not.toMatch(/runs as system/);
      expect(await stored(engine, object, 'born')).toBe(null);
    }, 30000);
  }
});

describe('CONTROL: platform system writes carry no mark and still land', () => {
  for (const object of OBJECTS) {
    it(`${object}: a sudo() derived from a user context, and a bare system context, insert, update and delete`, async () => {
      const engine = await boot();
      const sudo = engine.createContext({ ...PLAIN }).sudo().object(object);
      await sudo.insert(ROWS[object]('by_sudo'));
      expect(await stored(engine, object, 'by_sudo')).toMatchObject({ id: 'by_sudo' });
      await sudo.update(EDITS[object], { where: { id: 'by_sudo' } });
      expect(await stored(engine, object, 'by_sudo')).toMatchObject(EDITS[object]);
      await sudo.delete({ where: { id: 'by_sudo' } });
      expect(await stored(engine, object, 'by_sudo')).toBe(null);

      await engine.insert(object, ROWS[object]('by_system'), { context: { ...PLATFORM } } as never);
      expect(await stored(engine, object, 'by_system')).toMatchObject({ id: 'by_system' });
    }, 30000);
  }
});

/** A host handler writing `verb` on `object` through the api it is handed. */
function handlerWrite(object: string, verb: (typeof VERBS)[number]) {
  return async (api: any): Promise<void> => {
    const repo = api.object(object);
    if (verb === 'insert') await repo.insert(ROWS[object]('born'));
    else if (verb === 'update') await repo.update(EDITS[object], { where: { id: 'seeded' } });
    else await repo.delete({ where: { id: 'seeded' } });
  };
}

/** The id of the `qa_note` row a hook fired for, on either face of its input. */
const noteId = (hctx: any): unknown => hctx.result?.id ?? hctx.input?.data?.id ?? hctx.input?.id;

/** Bind an app-authored hook with no `runAs`, fire it by `trigger`'s write, return the refusal. */
async function fireInheritingHook(engine: ObjectQL, hook: Record<string, unknown>, trigger: Record<string, unknown>): Promise<any> {
  bindHooksToEngine(engine, [{ name: 'qa_inherit_hook', object: 'qa_note', events: ['afterInsert'], ...hook } as any], { packageId: 'qa' });
  return refusal(() => engine.insert('qa_note', { id: 'note_1', title: 'Note' }, { context: { ...trigger } } as never));
}

describe('an app-authored hook with no runAs, under a platform system write: governed writes to the four objects are refused', () => {
  for (const surface of ['body', 'handler'] as const) {
    for (const object of OBJECTS) {
      for (const verb of VERBS) {
        it(`${surface}: ${verb} on ${object} is refused and the store does not move`, async () => {
          const engine = await boot();
          const before = await seed(engine, object);
          const write = handlerWrite(object, verb);
          const hook = surface === 'body'
            ? { body: { language: 'js', source: bodySource(object, verb), capabilities: ['api.read', 'api.write'] } }
            : { handler: async (hctx: any) => write(hctx.api) };

          expectRefused(await fireInheritingHook(engine, hook, PLATFORM), object, verb, 'hook');

          expect(await stored(engine, object, 'seeded')).toEqual(before);
          expect(await stored(engine, object, 'born')).toBe(null);
          expect(await stored(engine, 'qa_note', 'note_1')).toBe(null);
        }, 30000);
      }
    }
  }

  it('the same hook still writes every other object', async () => {
    const engine = await boot();
    const err = await fireInheritingHook(engine, {
      body: {
        language: 'js',
        source: `await ctx.api.object('qa_note').update({ title: 'stamped' }, { where: { id: 'note_1' } });`,
        capabilities: ['api.read', 'api.write'],
      },
    }, PLATFORM);
    expect(err).toBe(null);
    expect(await stored(engine, 'qa_note', 'note_1')).toMatchObject({ title: 'stamped' });
  }, 30000);
});

describe("an app-authored hook's in-process ctx.api.sudo(): governed writes to the four objects are refused", () => {
  for (const object of OBJECTS) {
    for (const verb of VERBS) {
      it(`${verb} on ${object} is refused and the store does not move`, async () => {
        const engine = await boot();
        const before = await seed(engine, object);
        const write = handlerWrite(object, verb);

        expectRefused(
          await fireInheritingHook(engine, { handler: async (hctx: any) => write(hctx.api.sudo()) }, PLAIN),
          object, verb, 'hook',
        );

        expect(await stored(engine, object, 'seeded')).toEqual(before);
        expect(await stored(engine, object, 'born')).toBe(null);
      }, 30000);
    }
  }

  it("inside ctx.api.transaction, and under runAs: 'user', the same", async () => {
    const engine = await boot();
    const write = handlerWrite('sys_member', 'insert');
    expectRefused(
      await fireInheritingHook(engine, {
        handler: async (hctx: any) => hctx.api.transaction(async (trx: any) => write(trx.sudo())),
      }, PLAIN),
      'sys_member', 'insert', 'hook',
    );
    expectRefused(
      await fireInheritingHook(engine, { runAs: 'user', handler: async (hctx: any) => write(hctx.api.sudo()) }, PLAIN),
      'sys_member', 'insert', 'hook',
    );
    expect(await stored(engine, 'sys_member', 'born')).toBe(null);
  }, 30000);
});

describe("an action reached through ctx.api.object(x).execute(y): governed writes to the four objects are refused", () => {
  for (const object of OBJECTS) {
    it(`insert on ${object} is refused`, async () => {
      const engine = await boot();
      const write = handlerWrite(object, 'insert');
      engine.registerAction('qa_note', 'qa_reached_action', async (actx: any) => write(actx.api));

      expectRefused(
        await fireInheritingHook(engine, { handler: async (hctx: any) => hctx.api.object('qa_note').execute('qa_reached_action') }, PLAIN),
        object, 'insert', 'action',
      );

      expect(await stored(engine, object, 'born')).toBe(null);
    }, 30000);
  }
});

describe("CONTROL: an app-authored hook with no runAs, under an ordinary user's write, takes the ordinary gates", () => {
  for (const object of OBJECTS) {
    it(`${object}: the plain member's insert is refused by the ordinary gates, not by the elevation refusal`, async () => {
      const engine = await boot();
      const write = handlerWrite(object, 'insert');
      const err = await fireInheritingHook(engine, { handler: async (hctx: any) => write(hctx.api) }, PLAIN);
      expect(err, `the plain member's ${object} insert landed`).not.toBe(null);
      expect(rootRefusal(err).code).toBe('PERMISSION_DENIED');
      expect(String(err.message)).not.toMatch(/governed identity writes/);
      expect(await stored(engine, object, 'born')).toBe(null);
    }, 30000);
  }
});

describe('CONTROL: a hook registered in code, with no metadata binding, still writes the four objects', () => {
  for (const object of OBJECTS) {
    it(`${object}: inherited system context, its sudo(), and the declarative wrapper with no binding all land`, async () => {
      const engine = await boot();
      const insert = (id: string) => async (api: any) => api.object(object).insert(ROWS[object](id));
      const byInherit = insert('by_inherit');
      const bySudo = insert('by_sudo');
      const byWrapped = insert('by_wrapped');
      engine.registerHook('afterInsert', async (hctx: any) => {
        if (noteId(hctx) === 'note_sys') await byInherit(hctx.api);
        if (noteId(hctx) === 'note_user') await bySudo(hctx.api.sudo());
      }, { object: 'qa_note', packageId: 'sys:qa' });
      const meta = { name: 'qa_platform_wrapped', object: 'qa_note', events: ['afterInsert'] } as any;
      engine.registerHook('afterInsert', wrapDeclarativeHook(meta, async (hctx: any) => {
        if (noteId(hctx) === 'note_sys') await byWrapped(hctx.api);
      }), { object: 'qa_note', packageId: 'sys:qa' });

      await engine.insert('qa_note', { id: 'note_sys', title: 'Note' }, { context: { ...PLATFORM } } as never);
      await engine.insert('qa_note', { id: 'note_user', title: 'Note' }, { context: { ...PLAIN } } as never);

      for (const id of ['by_inherit', 'by_sudo', 'by_wrapped']) {
        expect(await stored(engine, object, id), `${id} on ${object} did not land`).toMatchObject({ id });
      }
    }, 30000);
  }
});

/**
 * [Ruling record 6787890900] The same elevations do not change or delete an
 * append-only object's rows: the paths above, each driven end to end, on two
 * append-only objects. The predicate is pinned beside the refusal
 * (`flow-system-identity-write-refusal.test.ts`, plugin-security); a system
 * flow's data nodes are pinned in service-automation
 * (`runas-system-append-only-write-refusal.integration.test.ts`).
 */
describe('app-automation elevation does not change or delete an append-only object\'s rows', () => {
  const LEDGERS: Record<string, { row: (id: string) => Record<string, unknown>; edit: Record<string, unknown> }> = {
    sys_audit_log: { row: (id) => ({ id, action: 'create', object_name: 'qa_note' }), edit: { action: 'delete' } },
    sys_activity: { row: (id) => ({ id, type: 'created', summary: 'Note created' }), edit: { summary: 'Note edited' } },
  };
  const LEDGER_NAMES = Object.keys(LEDGERS);
  const LEDGER_VERBS = ['update', 'delete'] as const;

  async function seedLedger(engine: ObjectQL, object: string): Promise<Record<string, unknown>> {
    await engine.insert(object, LEDGERS[object].row('seeded'), { context: { ...PLATFORM } } as never);
    return (await stored(engine, object, 'seeded'))!;
  }

  function ledgerSource(object: string, verb: (typeof LEDGER_VERBS)[number]): string {
    const repo = `ctx.api.object(${JSON.stringify(object)})`;
    return verb === 'update'
      ? `await ${repo}.update(${JSON.stringify(LEDGERS[object].edit)}, { where: { id: 'seeded' } });`
      : `await ${repo}.delete({ where: { id: 'seeded' } });`;
  }

  function ledgerWrite(object: string, verb: (typeof LEDGER_VERBS)[number]) {
    return async (api: any): Promise<void> => {
      const repo = api.object(object);
      if (verb === 'update') await repo.update(LEDGERS[object].edit, { where: { id: 'seeded' } });
      else await repo.delete({ where: { id: 'seeded' } });
    };
  }

  function expectLedgerRefused(err: any, object: string, verb: string, source: 'hook' | 'action'): void {
    expect(err, `${verb} on ${object} from the ${source} was not refused`).not.toBe(null);
    const root = rootRefusal(err);
    expect(root.code).toBe('PERMISSION_DENIED');
    expect(root.statusCode ?? root.status).toBe(403);
    expect(String(err.message)).toMatch(new RegExp(`'${object}' is append-only`));
    expect(String(err.message)).toMatch(source === 'hook' ? /a hook that runs as system/ : /an action body/);
  }

  for (const object of LEDGER_NAMES) {
    for (const verb of LEDGER_VERBS) {
      for (const surface of ['body', 'handler'] as const) {
        it(`a runAs:'system' hook ${surface}: ${verb} on ${object} is refused and the row does not move`, async () => {
          const engine = await boot();
          const before = await seedLedger(engine, object);
          const write = ledgerWrite(object, verb);
          const hook = surface === 'body'
            ? { runAs: 'system', body: { language: 'js', source: ledgerSource(object, verb), capabilities: ['api.read', 'api.write'] } }
            : { runAs: 'system', handler: async (hctx: any) => write(hctx.api) };

          expectLedgerRefused(await fireInheritingHook(engine, hook, PLAIN), object, verb, 'hook');

          expect(await stored(engine, object, 'seeded')).toEqual(before);
          expect(await stored(engine, 'qa_note', 'note_1')).toBe(null);
        }, 30000);
      }

      it(`an app-authored hook with no runAs under a platform write, and its ctx.api.sudo() under a user's: ${verb} on ${object} is refused`, async () => {
        const engine = await boot();
        const before = await seedLedger(engine, object);
        const write = ledgerWrite(object, verb);

        expectLedgerRefused(await fireInheritingHook(engine, { handler: async (hctx: any) => write(hctx.api) }, PLATFORM), object, verb, 'hook');
        const second = await boot();
        await seedLedger(second, object);
        expectLedgerRefused(await fireInheritingHook(second, { handler: async (hctx: any) => write(hctx.api.sudo()) }, PLAIN), object, verb, 'hook');

        expect(await stored(engine, object, 'seeded')).toEqual(before);
        expect(await stored(second, object, 'seeded')).toMatchObject({ id: 'seeded' });
      }, 30000);

      it(`an action body, through ctx.api and through ctx.engine: ${verb} on ${object} is refused and the row does not move`, async () => {
        const engine = await boot();
        const before = await seedLedger(engine, object);

        expectLedgerRefused(await runAction(engine, `${ledgerSource(object, verb)} return 1;`), object, verb, 'action');
        const facade = buildActionEngineFacade({} as never, engine, { ...PLAIN });
        expectLedgerRefused(
          await refusal(() => (verb === 'update' ? facade.update(object, 'seeded', LEDGERS[object].edit) : facade.delete(object, 'seeded'))),
          object, verb, 'action',
        );

        expect(await stored(engine, object, 'seeded')).toEqual(before);
      }, 30000);
    }
  }

  it('CONTROL: the same hook and body still read both ledgers and update and delete an ordinary object', async () => {
    const engine = await boot();
    for (const object of LEDGER_NAMES) await seedLedger(engine, object);
    const err = await runAction(
      engine,
      `const seen = [];
       for (const o of ${JSON.stringify(LEDGER_NAMES)}) seen.push((await ctx.api.object(o).find({ where: { id: 'seeded' } })).length);
       await ctx.api.object('qa_note').insert({ id: 'note_2', title: 'draft' });
       await ctx.api.object('qa_note').update({ title: String(seen.join(',')) }, { where: { id: 'note_2' } });
       await ctx.api.object('qa_note').insert({ id: 'note_3', title: 'gone' });
       await ctx.api.object('qa_note').delete({ where: { id: 'note_3' } });
       return 1;`,
    );
    expect(err).toBe(null);
    expect(await stored(engine, 'qa_note', 'note_2')).toMatchObject({ title: '1,1' });
    expect(await stored(engine, 'qa_note', 'note_3')).toBe(null);
  }, 30000);

  it("CONTROL: a platform service's hook writes its ledger row under an app-authored hook's write, its sudo() is refused one, and a platform writer updates and deletes both ledgers", async () => {
    const engine = await boot();
    let throughSudo: any = null;
    engine.registerHook('afterInsert', async (hctx: any) => {
      if (noteId(hctx) !== 'note_by_hook') return;
      await platformSystemApi(hctx.api)!.object('sys_audit_log').create({ id: 'platform_row', action: 'create' });
      throughSudo = await refusal(() => hctx.api.sudo().object('sys_audit_log').create({ id: 'sudo_row', action: 'create' }));
    }, { object: 'qa_note', packageId: 'sys:qa' });
    const err = await fireInheritingHook(engine, {
      runAs: 'system',
      handler: async (hctx: any) => { if (noteId(hctx) === 'note_1') await hctx.api.object('qa_note').insert({ id: 'note_by_hook', title: 'by hook' }); },
    }, PLAIN);
    expect(err).toBe(null);
    expect(await stored(engine, 'sys_audit_log', 'platform_row')).toMatchObject({ id: 'platform_row' });
    expectLedgerRefused(throughSudo, 'sys_audit_log', 'insert', 'hook');
    expect(await stored(engine, 'sys_audit_log', 'sudo_row')).toBe(null);

    for (const object of LEDGER_NAMES) {
      await seedLedger(engine, object);
      await engine.update(object, LEDGERS[object].edit, { where: { id: 'seeded' }, context: { ...PLATFORM } } as never);
      expect(await stored(engine, object, 'seeded')).toMatchObject(LEDGERS[object].edit);
      await engine.delete(object, { where: { id: 'seeded' }, context: { ...PLATFORM } } as never);
      expect(await stored(engine, object, 'seeded')).toBe(null);
    }
  }, 30000);
});

/** An append-only stand-in's row, and the column an update changes on it. */
const LEDGER_ROWS: Record<string, { row: (id: string) => Record<string, unknown>; edit: Record<string, unknown> }> = {
  sys_audit_log: { row: (id) => ({ id, action: 'create', object_name: 'qa_note' }), edit: { action: 'delete' } },
  sys_activity: { row: (id) => ({ id, type: 'created', summary: 'Note created' }), edit: { summary: 'Note edited' } },
};

describe('a scheduled job follows the same write rules as the app\'s other code', () => {
  withScheduledWorkOn();

  /** One job: what it writes, in each form code takes. */
  interface JobCase {
    name: string;
    body: string;
    handler: (c: JobHandlerContext) => Promise<unknown>;
    capabilities?: string[];
  }
  interface JobRun { error: any; trigger: unknown; executionContext: Record<string | symbol, unknown> | undefined }

  const FORMS = ['body', 'handler'] as const;
  const STARTS = ['clock', 'trigger'] as const;
  const REFUSED_VERBS: Record<string, readonly (typeof VERBS)[number][]> = {
    ...Object.fromEntries(OBJECTS.map((o) => [o, VERBS])),
    ...Object.fromEntries(Object.keys(LEDGER_ROWS).map((o) => [o, ['update', 'delete'] as const])),
  };
  const editOf = (object: string) => EDITS[object] ?? LEDGER_ROWS[object].edit;

  /** One job per refused verb of every judged object, writing through the documented way of each form. */
  const REFUSED_JOBS: Array<JobCase & { object: string; verb: (typeof VERBS)[number] }> = Object.entries(REFUSED_VERBS)
    .flatMap(([object, verbs]) => verbs.map((verb) => {
      const repo = `ctx.api.object(${JSON.stringify(object)})`;
      return {
        name: `qa_${verb}_${object}`,
        object,
        verb,
        body: verb === 'insert' ? bodySource(object, verb)
          : verb === 'update' ? `await ${repo}.update(${JSON.stringify(editOf(object))}, { where: { id: 'seeded' } });`
            : `await ${repo}.delete({ where: { id: 'seeded' } });`,
        handler: async ({ ql, executionContext }: JobHandlerContext) => {
          const engine = ql as unknown as ObjectQL;
          const options = { context: executionContext } as never;
          if (verb === 'insert') await engine.insert(object, ROWS[object]('born'), options);
          else if (verb === 'update') await engine.update(object, editOf(object), { where: { id: 'seeded' }, context: executionContext } as never);
          else await engine.delete(object, { where: { id: 'seeded' }, context: executionContext } as never);
        },
      };
    }));

  const adapters: DbJobAdapter[] = [];
  afterEach(async () => {
    while (adapters.length) await adapters.pop()?.destroy();
  });

  /**
   * Schedule `cases` through the binder on the real `DbJobAdapter`, run each
   * once as `start` says, and answer what each run met. The bundle is handed
   * raw, as an artifact already installed is: the save-time refusal is
   * `JobSchema`'s and is pinned in the spec.
   */
  async function runJobs(
    engine: ObjectQL,
    cases: JobCase[],
    form: (typeof FORMS)[number],
    start: (typeof STARTS)[number],
    opts: { organization?: string; services?: Record<string, unknown> } = { organization: 'org_default' },
  ): Promise<{ runs: Map<string, JobRun>; adapter: DbJobAdapter }> {
    const adapter = new DbJobAdapter({ engine: engine as never });
    adapters.push(adapter);
    const runs = new Map<string, JobRun>();
    /** The context each `handler` run was handed. */
    const handed = new Map<string, Record<string | symbol, unknown> | undefined>();
    const recording = {
      schedule: (name: string, schedule: never, run: (c: any) => Promise<any>, options: never) =>
        adapter.schedule(name, schedule, async (c: any) => {
          let error: unknown = null;
          try {
            return await run(c);
          } catch (e) {
            error = e;
            throw e;
          } finally {
            if (!runs.has(name)) runs.set(name, { error, trigger: c.trigger, executionContext: handed.get(name) });
          }
        }, options),
      cancel: (name: string) => adapter.cancel(name),
      listJobs: () => adapter.listJobs(),
    };
    const services: Record<string, unknown> = { job: recording, objectql: engine, ...opts.services };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const scheduled = await scheduleAppArtifactJobs(ctx as never, {
      id: 'com.example.qa_jobs',
      jobs: cases.map((c) => ({
        name: c.name,
        schedule: { type: 'interval', intervalMs: start === 'clock' ? 20 : 3_600_000 },
        ...(opts.organization ? { organization: opts.organization } : {}),
        ...(form === 'body'
          ? { body: { language: 'js', source: c.body, capabilities: c.capabilities ?? ['api.read', 'api.write'] } }
          : { handler: c.name }),
      })),
      functions: Object.fromEntries(cases.map((c) => [c.name, async (jobCtx: JobHandlerContext) => {
        handed.set(c.name, jobCtx.executionContext as never);
        return c.handler(jobCtx);
      }])),
    }, { appId: 'com.example.qa_jobs', ql: engine as never, source: 'Test' });
    expect({ failed: scheduled.failed, notScheduled: scheduled.notScheduled }).toEqual({ failed: [], notScheduled: [] });

    if (start === 'trigger') for (const c of cases) await adapter.trigger(c.name);
    else await vi.waitFor(() => expect(runs.size).toBe(cases.length), { timeout: 20_000, interval: 20 });
    return { runs, adapter };
  }

  const bootWithHistory = () => boot([SysJob, SysJobRun]);

  for (const form of FORMS) {
    for (const start of STARTS) {
      it(`a job ${form}, ${start === 'clock' ? 'run by the clock' : 'started by hand'}: every governed identity write and every change of an append-only row is refused, and the store does not move`, async () => {
        const engine = await bootWithHistory();
        const before = new Map<string, unknown>();
        for (const object of OBJECTS) before.set(object, await seed(engine, object));
        for (const [object, { row }] of Object.entries(LEDGER_ROWS)) {
          await engine.insert(object, row('seeded'), { context: { ...PLATFORM } } as never);
          before.set(object, await stored(engine, object, 'seeded'));
        }

        const { runs } = await runJobs(engine, REFUSED_JOBS, form, start);

        for (const { name, object, verb } of REFUSED_JOBS) {
          const run = runs.get(name)!;
          expect(run.trigger, name).toBe(start === 'clock' ? 'schedule' : 'manual');
          expect(run.error, `${verb} on ${object} from the job was not refused`).not.toBe(null);
          const root = rootRefusal(run.error);
          expect({ code: root.code, status: root.statusCode ?? root.status }, name).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
          expect(String(run.error.message)).toMatch(/a job \(a job runs as system\)/);
          expect(String(run.error.message)).toMatch(
            object in LEDGER_ROWS ? new RegExp(`'${object}' is append-only`)
              : object === 'sys_member' || object === 'sys_invitation' ? /organization endpoints/
                : /a flow whose runAs is 'user'/,
          );
          expect(await stored(engine, object, 'seeded'), name).toEqual(before.get(object));
          expect(await stored(engine, object, 'born'), name).toBe(null);
        }
      }, 60000);

      it(`CONTROL: a job ${form}, ${start === 'clock' ? 'run by the clock' : 'started by hand'}: reads those objects, writes ordinary records, and its run is recorded`, async () => {
        const engine = await bootWithHistory();
        for (const object of OBJECTS) await seed(engine, object);
        const ordinary: JobCase = {
          name: 'qa_ordinary',
          body: `const seen = [];
            for (const o of ${JSON.stringify(OBJECTS)}) seen.push((await ctx.api.object(o).find({ where: { id: 'seeded' } })).length);
            const notes = ctx.api.object('qa_note');
            if ((await notes.count({})) > 0) return;
            await notes.insert({ id: 'note_job', title: 'draft' });
            await notes.update({ title: seen.join(',') }, { where: { id: 'note_job' } });
            await notes.insert({ id: 'note_gone', title: 'gone' });
            await notes.delete({ where: { id: 'note_gone' } });`,
          handler: async ({ ql, executionContext: context }) => {
            const e = ql as unknown as ObjectQL;
            const seen: number[] = [];
            for (const o of OBJECTS) seen.push(((await e.find(o, { where: { id: 'seeded' }, context } as never)) as unknown[]).length);
            if (((await e.find('qa_note', { context } as never)) as unknown[]).length > 0) return;
            await e.insert('qa_note', { id: 'note_job', title: 'draft' }, { context } as never);
            await e.update('qa_note', { title: seen.join(',') }, { where: { id: 'note_job' }, context } as never);
            await e.insert('qa_note', { id: 'note_gone', title: 'gone' }, { context } as never);
            await e.delete('qa_note', { where: { id: 'note_gone' }, context } as never);
          },
        };
        const { runs, adapter } = await runJobs(engine, [ordinary], form, start);

        expect(runs.get('qa_ordinary')!.error).toBe(null);
        expect(await stored(engine, 'qa_note', 'note_job')).toMatchObject({ title: '1,1,1,1', organization_id: 'org_default' });
        expect(await stored(engine, 'qa_note', 'note_gone')).toBe(null);
        // The job service's own rows: append-only, and written by the platform.
        await adapter.destroy();
        const history = (await engine.find('sys_job_run', { where: { job_name: 'qa_ordinary' }, context: { isSystem: true } } as never)) as any[];
        expect(history.length).toBeGreaterThan(0);
        expect(history[0]).toMatchObject({ status: 'success' });
      }, 60000);
    }
  }

  it('the refusal is recorded on the run: the job history says `failed`, and why', async () => {
    const engine = await bootWithHistory();
    const { adapter } = await runJobs(engine, [REFUSED_JOBS.find((j) => j.name === 'qa_insert_sys_member')!], 'body', 'trigger');
    await adapter.destroy();
    const history = (await engine.find('sys_job_run', { where: { job_name: 'qa_insert_sys_member' }, context: { isSystem: true } } as never)) as any[];
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe('failed');
    expect(String(history[0].error)).toMatch(/from a job \(a job runs as system\) is refused/);
  }, 30000);

  it('a job that declares no organization is judged the same, and the context it is handed carries the mark and no organization', async () => {
    const engine = await bootWithHistory();
    const cases = REFUSED_JOBS.filter((j) => j.name === 'qa_insert_sys_member' || j.name === 'qa_delete_sys_audit_log');
    await engine.insert('sys_audit_log', LEDGER_ROWS.sys_audit_log.row('seeded'), { context: { ...PLATFORM } } as never);
    const { runs } = await runJobs(engine, cases, 'handler', 'trigger', {});
    for (const { name } of cases) {
      const run = runs.get(name)!;
      expect(rootRefusal(run.error).code, name).toBe('PERMISSION_DENIED');
      expect(String(run.error.message)).toMatch(/a job runs as system/);
      expect(Object.keys(run.executionContext!)).toEqual(['isSystem']);
      expect(appAutomationElevationOf(run.executionContext)).toBe('job');
    }
    // Fresh per run: what one run does to its context reaches no other.
    expect(runs.get(cases[0].name)!.executionContext).not.toBe(runs.get(cases[1].name)!.executionContext);
  }, 30000);

  it('inside ctx.api.transaction the same: the governed write is refused, and the transaction keeps nothing', async () => {
    const engine = await bootWithHistory();
    const { runs } = await runJobs(engine, [{
      name: 'qa_in_transaction',
      body: `await ctx.api.transaction(async (trx) => {
          await trx.object('qa_note').insert({ id: 'note_trx', title: 'x' });
          await trx.object('sys_member').insert(${JSON.stringify(ROWS.sys_member('born'))});
        });`,
      capabilities: ['api.read', 'api.write', 'api.transaction'],
      handler: async () => undefined,
    }], 'body', 'trigger');
    const { error } = runs.get('qa_in_transaction')!;
    expect(rootRefusal(error).code).toBe('PERMISSION_DENIED');
    expect(await stored(engine, 'sys_member', 'born')).toBe(null);
    expect(await stored(engine, 'qa_note', 'note_trx')).toBe(null);
  }, 30000);

  it("an app-authored hook set off by a job's write is judged as the job's: its governed write is refused, and the job's write with it", async () => {
    const engine = await bootWithHistory();
    bindHooksToEngine(engine, [{
      name: 'qa_job_nested_hook', object: 'qa_note', events: ['afterInsert'],
      body: { language: 'js', source: bodySource('sys_member', 'insert'), capabilities: ['api.read', 'api.write'] },
    } as any], { packageId: 'qa' });
    const { runs } = await runJobs(engine, [{
      name: 'qa_nested',
      body: `await ctx.api.object('qa_note').insert({ id: 'note_nested', title: 'x' });`,
      handler: async () => undefined,
    }], 'body', 'trigger');
    expect(rootRefusal(runs.get('qa_nested')!.error).code).toBe('PERMISSION_DENIED');
    expect(await stored(engine, 'sys_member', 'born')).toBe(null);
    expect(await stored(engine, 'qa_note', 'note_nested')).toBe(null);
  }, 30000);

  it('CONTROL: the platform doors of a job body still answer: ctx.email.send and ctx.activity.append', async () => {
    // The mail door counts the mail log before it sends.
    const engine = await boot([SysJob, SysJobRun, inline('sys_email', ['origin', 'organization_id'], { managedBy: 'append-only' })]);
    await engine.insert('qa_note', { id: 'note_1', title: 'Note' }, { context: { ...PLATFORM } } as never);
    const sent: any[] = [];
    const appended: any[] = [];
    const { runs } = await runJobs(engine, [{
      name: 'qa_doors',
      capabilities: ['email.send', 'activity.append'],
      body: `await ctx.email.send({ to: 'ann@example.test', subject: 'Nightly', text: 'Done.' });
        await ctx.activity.append({ object: 'qa_note', recordId: 'note_1', type: 'commented', summary: 'Checked nightly' });`,
      handler: async () => undefined,
    }], 'body', 'trigger', {
      organization: 'org_default',
      services: {
        email: {
          getDefaultFrom: () => ({ address: 'noreply@example.test' }),
          send: async (m: unknown) => { sent.push(m); return { id: 'em_1', status: 'sent' }; },
        },
        audit: { appendAppActivity: async (entry: unknown) => { appended.push(entry); return { id: 'act_1' }; } },
      },
    });
    expect(runs.get('qa_doors')!.error).toBe(null);
    expect(sent).toHaveLength(1);
    expect(appended).toHaveLength(1);
  }, 30000);

  it.each(FORMS)('[#47162] a job %s stores no total of its own in a roll-up: the rest of the write is stored', async (form) => {
    const engine = await boot([SysJob, SysJobRun, ...SHELF_AND_LINES]);
    await seedShelf(engine);
    const { runs } = await runJobs(engine, [{
      name: 'qa_total',
      body: `await ctx.api.object('qa_shelf').update({ id: 's1', title: 'job', total: 999 });`,
      handler: async ({ ql, executionContext }) => {
        await (ql as unknown as ObjectQL).update('qa_shelf', { id: 's1', title: 'job', total: 999 }, { context: executionContext } as never);
      },
    }], form, 'trigger');
    expect(runs.get('qa_total')!.error).toBe(null);
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ title: 'job', total: 30 });
  }, 30000);

  it('[#47162] an import a job starts, historical ones included, does not either, and its row names the drop', async () => {
    const engine = await boot([SysJob, SysJobRun, ...SHELF_AND_LINES]);
    await seedShelf(engine);
    const load = (context: unknown, treatAsHistorical: boolean) => runImport({
      p: new ObjectStackProtocolImplementation(engine as never) as never, objectName: 'qa_shelf', context: context as never,
      rows: [{ id: 's1', title: 'import', total: 999 }], metaMap: new Map(), writeMode: 'update', matchFields: ['id'],
      dryRun: false, runAutomations: true, treatAsHistorical, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false,
    });
    const answers: any[] = [];
    const { runs } = await runJobs(engine, [{
      name: 'qa_import',
      body: '',
      handler: async ({ executionContext }) => { for (const historical of [false, true]) answers.push(await load(executionContext, historical)); },
    }], 'handler', 'trigger');
    expect(runs.get('qa_import')!.error).toBe(null);
    for (const answer of answers) {
      expect(answer).toMatchObject({ updated: 1, errors: 0 });
      expect(answer.results[0].droppedFields).toEqual([{ object: 'qa_shelf', fields: ['total'], reason: 'readonly' }]);
    }
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ title: 'import', total: 30 });
    // CONTROL: the historical import platform code runs keeps the total it carries.
    expect(await load(PLATFORM, true)).toMatchObject({ updated: 1, errors: 0 });
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ total: 999 });
  }, 30000);
});

/** [#47162] A parent with a roll-up, and its lines. */
const SHELF_AND_LINES = [
  inline('qa_shelf', ['title', 'organization_id'], {
    fields: {
      id: pk, title: text('title'), organization_id: text('organization_id'),
      total: { name: 'total', type: 'summary', summaryOperations: { object: 'qa_line', field: 'amount', function: 'sum', relationshipField: 'shelf' } },
    },
  }),
  inline('qa_line', [], {
    fields: {
      id: pk, organization_id: text('organization_id'), amount: { name: 'amount', type: 'number' },
      shelf: { name: 'shelf', type: 'lookup', reference: 'qa_shelf' },
    },
  }),
];
/** One parent whose two lines sum to 30, stored as the platform writes them. */
async function seedShelf(engine: ObjectQL): Promise<void> {
  const context = { ...PLATFORM };
  await engine.insert('qa_shelf', { id: 's1', title: 'old' }, { context } as never);
  await engine.insert('qa_line', [{ id: 'l1', shelf: 's1', amount: 10 }, { id: 'l2', shelf: 's1', amount: 20 }], { context } as never);
  expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ total: 30 });
}

/**
 * [#47162] The ruling 「应用代码都不能改」 (2026-12-30), on the bodies the platform
 * really runs: a value of their own for a roll-up is not stored on an update,
 * though each runs as the system. The doors of the engine, the report and the
 * refusal: `summary-hook-overwrite-47095.test.ts` (objectql).
 */
describe('[#47162] a hook and an action store no total of their own in a roll-up', () => {
  const bindOwnTotal = (engine: ObjectQL, hook: Record<string, unknown>) => bindHooksToEngine(engine, [{
    name: 'qa_own_total', object: 'qa_shelf', events: ['afterUpdate'],
    body: {
      language: 'js',
      source: `if (ctx.input.title !== 'hook') await ctx.api.object('qa_shelf').update({ id: 's1', title: 'hook', total: 999 });`,
      capabilities: ['api.read', 'api.write'],
    },
    ...hook,
  } as any], { packageId: 'qa' });

  it.each([{}, { runAs: 'system' }])('a sandboxed hook body of the parent, %o, when a line changes and when the parent is edited', async (hook) => {
    const engine = await boot(SHELF_AND_LINES);
    await seedShelf(engine);
    bindOwnTotal(engine, hook);
    await engine.update('qa_line', { id: 'l1', amount: 15 }, { context: { ...PLATFORM } } as never);
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ title: 'hook', total: 35 });
    await engine.update('qa_shelf', { id: 's1', title: 'edited' }, { context: { ...PLATFORM } } as never);
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ title: 'hook', total: 35 });
  }, 30000);

  it('an action body, through `ctx.api` and through `ctx.engine`', async () => {
    const engine = await boot(SHELF_AND_LINES);
    await seedShelf(engine);
    expect(await runAction(engine, `await ctx.api.object('qa_shelf').update({ id: 's1', title: 'api', total: 999 });`)).toBe(null);
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ title: 'api', total: 30 });
    await buildActionEngineFacade({} as never, engine, { ...PLAIN }).update('qa_shelf', 's1', { title: 'engine', total: 999 });
    expect(await stored(engine, 'qa_shelf', 's1')).toMatchObject({ title: 'engine', total: 30 });
  }, 30000);
});

/**
 * One list of the kinds of body the sandbox runs, and one of the elevations
 * that carry the mark: a kind added to either without the other does not
 * compile, and is red here. The one kind without a mark is the script of a flow
 * step: it is handed no `ctx.api`, so nothing it does is written under any context.
 */
describe('every kind of app body runs under a mark of its own', () => {
  type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
  type WritingKind = Exclude<ScriptOrigin['kind'], 'flow'>;
  const SAME: Same<WritingKind, AppAutomationElevation> = true;
  const KINDS: Record<WritingKind, true> = { hook: true, action: true, job: true };

  it('the sandbox\'s origin kinds are the mark\'s kinds', () => {
    expect(SAME).toBe(true);
    expect([...APP_AUTOMATION_ELEVATIONS].sort()).toEqual(Object.keys(KINDS).sort());
  });
});
