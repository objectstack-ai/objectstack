// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `HookContext`, `ActionContext` and `JobContext` (named with an object, the
 * types an app writes its code against) hold what the runner really hands a
 * body: no member more and none fewer.
 *
 * One body of each kind runs through the real body runner and the real
 * sandbox and answers the names it finds. The other side of each comparison is
 * a list the COMPILER holds to the type: {@link membersOf} refuses a name the
 * type does not have, and a list that leaves one out (`check:test-typecheck`
 * compiles this file). So a member added to the runner alone, or to a type
 * alone, fails here.
 */

import { describe, expect, it } from 'vitest';
import type { BatchHookContext, BatchHookRecord, BodyApi, BodyLog, BodyObjectApi, HookContext } from '@objectstack/spec/data';
import type { ActionContext } from '@objectstack/spec/ui';
import type { JobContext } from '@objectstack/spec/system';
import { bindHooksToEngine, ObjectQL } from '@objectstack/objectql';
import type { ActorUser } from '../security/actor-user.js';
import { actionBodyRunnerFactory, hookBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

type Complete<T, Names extends readonly (keyof T)[]> =
  Exclude<keyof T, Names[number]> extends never ? unknown : { leftOut: Exclude<keyof T, Names[number]> };

/** Every member of `T`, sorted. A list that names one more or one fewer does not compile. */
const membersOf =
  <T>() =>
  <const Names extends readonly (keyof T)[]>(names: Names & Complete<T, Names>): string[] =>
    [...(names as readonly (keyof T)[])].map(String).sort();

/**
 * Installed on every body only to refuse: the sandbox answers each of these
 * with the form that works, so no type offers it.
 */
const REFUSED_OBJECT_METHODS = ['deleteMany', 'updateMany', 'upsert'];

const PROBE = `
  const names = (value) => Object.keys(value).filter((name) => value[name] !== null && value[name] !== undefined).sort();
  ctx.log.info('members', {
    ctx: names(ctx),
    // The transaction's own steps, which ctx.api.transaction calls.
    api: names(ctx.api).filter((name) => !name.startsWith('__')),
    object: names(ctx.api.object('probe_article')),
    log: names(ctx.log),
    crypto: names(ctx.crypto),
    email: names(ctx.email),
    activity: names(ctx.activity),
    workCalendar: names(ctx.workCalendar),
    notification: names(ctx.notification),
    settings: names(ctx.settings),
    // A batch hook has none, and reading it there is refused.
    dispatch: Object.keys(ctx).includes('dispatch') && ctx.dispatch ? names(ctx.dispatch) : [],
  });
`;

const body = { language: 'js', source: PROBE, capabilities: ['log'] };

/** The runner's options, and what the probe reported through `ctx.log`. */
function harness() {
  const seen: Record<string, string[]>[] = [];
  const logger = {
    debug: () => {},
    info: (_message: string, data?: unknown) => { seen.push(data as Record<string, string[]>); },
    warn: () => {},
    error: () => {},
  };
  // The probe reads no record, so the engine is never asked.
  const ql = {};
  // A job's context names no currency: it is read from the organization's settings.
  const getService = () => ({ get: async (_namespace: string, key: string) => ({ value: key === 'currency' ? 'EUR' : undefined }) });
  return { runner: new QuickJSScriptRunner(), options: { ql, appId: 'probe', logger, getService } as any, seen };
}

const row = { id: 'rec_1', title: 'A' };
const executionContext = { userId: 'usr_1', timezone: 'UTC', currency: 'EUR' };

/** The user of an action is the one the dispatch doors build, in both directions. */
export const asTyped = (user: ActorUser): ActionContext['user'] => user;
export const asBuilt = (user: ActionContext['user']): ActorUser => user;

const API = membersOf<BodyApi>()(['object', 'transaction']);
const OBJECT = membersOf<BodyObjectApi>()([
  'find', 'findOne', 'count', 'aggregate', 'insert', 'update', 'updateById', 'updateEach', 'delete',
]);
const LOG = membersOf<BodyLog>()(['debug', 'info', 'warn', 'error']);

/** What a body of every kind gets, compared both ways. */
function expectShared(members: Record<string, string[]>): void {
  expect(members.api).toEqual(API);
  expect(members.object).toEqual([...OBJECT, ...REFUSED_OBJECT_METHODS].sort());
  expect(members.log).toEqual(LOG);
  expect(members.crypto).toEqual(membersOf<JobContext['crypto']>()(['randomUUID']));
  expect(members.activity).toEqual(membersOf<JobContext['activity']>()(['append']));
  expect(members.workCalendar).toEqual(membersOf<JobContext['workCalendar']>()(['workingDays']));
  expect(members.notification).toEqual(membersOf<JobContext['notification']>()(['send']));
  expect(members.settings).toEqual(membersOf<JobContext['settings']>()(['read']));
  expect(members.email).toEqual(membersOf<JobContext['email']>()(['send']));
}

describe('the typed contexts name what the sandbox installs', () => {
  it('hook', async () => {
    const { runner, options, seen } = harness();
    const run = hookBodyRunnerFactory(runner, options)({
      name: 'probe', object: 'probe_article', events: ['afterUpdate'], body,
    } as any)!;
    // Every member the engine can set on one dispatch, all set.
    await run({
      event: 'afterUpdate',
      object: 'probe_article',
      input: { id: 'rec_1', data: { title: 'B' }, options: { multi: true, where: { title: 'A' } } },
      previous: row,
      result: { ...row, title: 'B' },
      user: { id: 'usr_1', name: 'Ada', email: 'ada@example.com', organizationId: 'org_1' },
      session: { userId: 'usr_1' },
      dispatch: { mode: 'per-row', index: 0, scope: {} },
      provenance: { flowRunId: 'run_1' },
      referentialFieldClear: true,
      referentialCascadeDelete: true,
      notice: () => {},
      api: { executionContext },
      ql: {},
      submitted: { title: 'B' },
      transaction: {},
    });

    const [members] = seen;
    expectShared(members);
    const typed = membersOf<HookContext<'probe_article'>>()([
      'event', 'object', 'input', 'previous', 'result', 'user', 'session', 'dispatch', 'provenance',
      'referentialFieldClear', 'referentialCascadeDelete', 'api', 'log', 'crypto', 'timezone', 'currency',
      'title', 'text', 'notice', 'activity', 'workCalendar', 'notification', 'settings',
    ]);
    // `ctx.email` is there and refuses: a hook body cannot send mail.
    expect(members.ctx).toEqual([...typed, 'email'].sort());
    expect(members.dispatch).toEqual(membersOf<NonNullable<HookContext<'probe_article'>['dispatch']>>()(['mode', 'index']));
  });

  it('batch hook', async () => {
    const { runner, options, seen } = harness();
    const engine = new ObjectQL() as any;
    let handler: ((ctx: any) => Promise<void>) | undefined;
    engine.registerHook = (_event: string, wrapped: any) => { handler = wrapped; };
    bindHooksToEngine(engine, [{
      name: 'probe', object: 'probe_article', events: ['afterInsert'], batch: true,
      body: { ...body, source: `${body.source}\nctx.log.info('record', { members: Object.keys(ctx.records[0]).sort() });` },
    } as any], { bodyRunner: hookBodyRunnerFactory(runner, options), packageId: 'probe' });
    await handler!({
      event: 'afterInsert',
      object: 'probe_article',
      input: { data: { title: 'B' }, options: {} },
      result: row,
      user: { id: 'usr_1' },
      session: { userId: 'usr_1' },
      dispatch: { mode: 'record', index: 0, scope: {} },
      provenance: { flowRunId: 'run_1' },
      notice: () => {},
      api: { executionContext },
      ql: {},
    });

    const [members, record] = seen;
    expectShared(members);
    const typed = membersOf<BatchHookContext<'probe_article'>>()([
      'event', 'object', 'records', 'user', 'session', 'provenance', 'api', 'log', 'crypto', 'timezone', 'currency', 'text', 'activity', 'workCalendar', 'notification', 'settings',
    ]);
    expect(members.ctx).toEqual([...typed, 'email'].sort());
    expect((record as any).members).toEqual(membersOf<BatchHookRecord<'probe_article'>>()(['index', 'input', 'result', 'title', 'notice']));
  });

  it('action', async () => {
    const { runner, options, seen } = harness();
    const run = actionBodyRunnerFactory(runner, options)({ name: 'probe', object: 'probe_article', type: 'script', body })!;
    await run({
      object: 'probe_article',
      params: { reason: 'x' },
      record: row,
      recordId: 'rec_1',
      recordLoadDenied: true,
      user: {
        id: 'usr_1', userId: 'usr_1', name: 'Ada', displayName: 'Ada', email: 'ada@example.com', organizationId: 'org_1',
        positions: [], isPlatformAdmin: false, permissions: [], systemPermissions: [],
      },
      session: { userId: 'usr_1' },
      executionContext,
    });

    const [members] = seen;
    expectShared(members);
    expect(members.ctx).toEqual(membersOf<ActionContext<'probe_article', { reason: string }>>()([
      'input', 'object', 'record', 'recordId', 'recordLoadDenied', 'user', 'session',
      'api', 'log', 'crypto', 'timezone', 'currency', 'text', 'email', 'activity', 'workCalendar', 'notification', 'settings',
    ]));
  });

  it('job', async () => {
    const { runner, options, seen } = harness();
    await jobBodyRunnerFactory(runner, options)({ name: 'probe', body })!({} as any);

    const [members] = seen;
    expectShared(members);
    expect(members.ctx).toEqual(membersOf<JobContext>()(['api', 'log', 'crypto', 'timezone', 'currency', 'email', 'activity', 'workCalendar', 'notification', 'settings']));
  });
});
