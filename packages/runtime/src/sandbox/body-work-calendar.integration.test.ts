// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.workCalendar.workingDays` (capability `calendar.read`): a hook, an
 * action and a job body read the working days of a span, on the calendar of
 * the organization the HOST resolved.
 *
 * Measured in composition: a real `ObjectQL` with the real calendar objects on
 * a real SQLite database (one connection), the real calendar service under the
 * `isolated` posture, the real body runners and `QuickJSScriptRunner`. Every
 * read of a calendar table that is not the system's is refused here, as a
 * member's is in a deployment.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, WorkCalendarService, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysWorkCalendar, SysWorkCalendarException } from '@objectstack/platform-objects/system';
import { BODY_WORKING_DAYS_SPAN_LIMIT, type BodyWorkingDays } from '@objectstack/spec/data';
import { actionBodyRunnerFactory, hookBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const ORDER = {
  name: 'bwc_order',
  fields: {
    title: { type: 'text', name: 'title' },
    organization_id: { type: 'text', name: 'organization_id' },
    planned: { type: 'textarea', name: 'planned' },
  },
};
const OBJECTS = [ORDER, SysWorkCalendar, SysWorkCalendarException];
const SHIFT = '09:00-18:00';
const WEEK = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map((d) => [`${d}_periods`, SHIFT]));
const ann = { userId: 'usr_ann', tenantId: 'org_a', permissions: ['member'] };

/** What a body makes of the call: the answer, or what it can read off the refusal. */
const ask = (input: string): string => `
  try { return await ctx.workCalendar.workingDays(${input}); }
  catch (e) { return { code: e.code, status: e.status, message: e.message, maintained_from: e.maintained_from, maintained_through: e.maintained_through }; }`;
// Friday 1 October 2027 starts a holiday week; Saturday 9 October is worked for it.
const OCTOBER = "{ from: '2027-09-29', through: '2027-10-12' }";
const OCTOBER_DAYS = ['2027-09-29', '2027-09-30', '2027-10-08', '2027-10-09', '2027-10-11', '2027-10-12'];

type Answer = BodyWorkingDays & { status?: number; message?: string };

describe('a script body reads the working days of a span', () => {
  let engine: ObjectQL | undefined;
  afterEach(async () => {
    configureJobWorkerEntry(undefined);
    await engine?.destroy().catch(() => {});
    engine = undefined;
  });

  async function boot(posture: 'isolated' | 'single' = 'isolated') {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const e = new ObjectQL();
    engine = e;
    e.registerDriver(driver as any, true);
    await e.init();
    e.setTenancyPostureProvider(() => posture);
    for (const o of OBJECTS) e.registry.registerObject(o as any);
    // After the registry has added each object's own columns, the organization's among them.
    await driver.initObjects(OBJECTS.map((o) => e.registry.getObject(o.name)) as any);
    const reads: string[] = [];
    e.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (op.operation === 'find' && String(op.object).startsWith('sys_work_calendar')) {
        if (op.context?.isSystem !== true) throw Object.assign(new Error('no read on the calendar'), { code: 'PERMISSION_DENIED' });
        reads.push(op.object);
      }
      await next();
    });
    const calendar = async (organization: string, values: Record<string, unknown>, exceptions: Array<Record<string, unknown>> = []) => {
      const context = { isSystem: true, tenantId: organization };
      const row = (await e.insert('sys_work_calendar', {
        // adr0112-ok: D6b — a calendar's persisted `code` column, not an error code
        code: 'standard', name: 'Standard', timezone: 'Asia/Shanghai', is_default: true, organization_id: organization,
        maintained_from: '2027-01-01', maintained_through: '2027-12-31', ...WEEK, ...values,
      }, { context } as any)) as { id: string };
      for (const x of exceptions) await e.insert('sys_work_calendar_exception', { calendar: row.id, organization_id: organization, ...x }, { context } as any);
    };
    await calendar('org_a', {}, [
      ...['01', '04', '05', '06', '07'].map((d) => ({ date: `2027-10-${d}`, kind: 'off' })),
      { date: '2027-10-09', kind: 'on', periods: SHIFT },
    ]);
    const service = new WorkCalendarService({ getEngine: () => e as any });
    configureJobWorkerEntry('in-process');
    const opts = { ql: e, appId: 'bwc', getService: (name: string) => (name === 'work-calendar' ? service : undefined) };
    const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000, actionTimeoutMs: 10_000 });
    const body = (source: string, capabilities = ['calendar.read', 'api.read', 'api.write', 'api.transaction']) => ({ language: 'js', source, capabilities });
    return {
      e, service, reads, calendar,
      async action(source: string, context: Record<string, unknown> = ann, capabilities?: string[]): Promise<Answer> {
        const handler = actionBodyRunnerFactory(runner, opts as any)({ name: 'plan', object: 'bwc_order', type: 'script', body: body(source, capabilities) } as any)!;
        return (await handler({ object: 'bwc_order', params: {}, user: { id: context.userId }, executionContext: { ...context, isSystem: true } } as any)) as Answer;
      },
      /** A job's answer is no value of its run, so the body stores it. */
      async job(input: string, organization: string | undefined): Promise<Answer> {
        const source = `const answer = await (async () => {${ask(input)}})();
          await ctx.api.object('bwc_order').insert({ title: 'job', organization_id: '${organization ?? 'org_none'}', planned: JSON.stringify(answer) });`;
        await jobBodyRunnerFactory(runner, opts as any)({ name: 'nightly', organization, body: body(source) } as any)!({} as any);
        const [row] = (await e.find('bwc_order', { where: { title: 'job' } }, { context: { isSystem: true } } as any)) as Array<{ planned: string }>;
        return JSON.parse(row!.planned) as Answer;
      },
      hook(events: string[], input: string, more: Record<string, unknown> = {}): Answer[] {
        const answers: Answer[] = [];
        // A hook body's own log line carries its answer out.
        const bound = bindHooksToEngine(e, [{
          name: 'on_order', object: 'bwc_order', events,
          body: body(`ctx.log.info('answer', await (async () => {${ask(input)}})());`, ['calendar.read', 'log']), ...more,
        } as any], {
          packageId: 'bwc',
          bodyRunner: hookBodyRunnerFactory(runner, {
            ...opts,
            logger: { info: (_m: string, meta: any) => { if (meta?.code) answers.push(meta); }, debug() {}, warn() {}, error() {} },
          } as any),
        });
        expect(bound.errors).toEqual([]);
        return answers;
      },
    };
  }

  it('an action, a hook and a job each get the days: a holiday is out and a make-up Saturday is in', async () => {
    const t = await boot();
    // adr0112-ok: D6b — a calendar's persisted `code` column, not an error code
    const expected = { code: 'standard', maintained_from: '2027-01-01', maintained_through: '2027-12-31', days: OCTOBER_DAYS };
    // CONTROL: the member may not read the calendar's own records.
    await expect(t.e.find('sys_work_calendar', {}, { context: ann } as any)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await t.action(ask(OCTOBER))).toEqual(expected);
    const answers = t.hook(['afterInsert'], OCTOBER);
    await t.e.insert('bwc_order', { title: 'x' }, { context: ann } as any);
    expect(answers).toEqual([expect.objectContaining(expected)]);
    expect(await t.job(OCTOBER, 'org_a')).toEqual(expected);
  });

  it('the days are the ones addWorkingDays and workingDaysBetween count', async () => {
    const t = await boot();
    const { days } = await t.action(ask("{ from: '2027-01-01', through: '2027-12-31' }"));
    const ref = { organizationId: 'org_a', calendar: undefined };
    expect(days.length).toBe((await t.service.workingDaysBetween(ref, '2027-01-01', '2027-12-31')) + 1);
    for (const at of [0, 190, days.length - 2]) expect(await t.service.addWorkingDays(ref, days[at]!, 1)).toBe(days[at + 1]);
  });

  it('a body without the capability is refused, and the message names it', async () => {
    const t = await boot();
    await expect(t.action(`return await ctx.workCalendar.workingDays(${OCTOBER});`, ann, ['api.read'])).rejects.toMatchObject({
      code: 'INSUFFICIENT_PRIVILEGES', status: 403,
      message: expect.stringContaining("capability 'calendar.read' not granted to action 'plan' (called ctx.workCalendar.workingDays)"),
    });
    expect(t.reads).toEqual([]);
  });

  it('two organizations with the same code each get their own days, in an action, a hook and a job', async () => {
    const t = await boot();
    await t.calendar('org_b', { maintained_through: '2028-12-31' });
    const october = "{ from: '2027-10-01', through: '2027-10-01', calendar: 'standard' }";
    const bob = { userId: 'usr_bob', tenantId: 'org_b' };
    expect((await t.action(ask(october), bob)).days).toEqual(['2027-10-01']);
    expect((await t.action(ask(october))).days).toEqual([]);
    expect((await t.job(october, 'org_b')).days).toEqual(['2027-10-01']);

    // A hook reads the record's own organization: a system write names none of its own.
    const answers = t.hook(['afterInsert', 'beforeUpdate', 'afterUpdate'], october);
    const row = (await t.e.insert('bwc_order', { title: 'b', organization_id: 'org_b' }, { context: { isSystem: true } } as any)) as { id: string };
    await t.e.update('bwc_order', { id: row.id, title: 'b2' }, { context: { isSystem: true } } as any);
    expect(answers.map((a) => a.days)).toEqual([['2027-10-01'], ['2027-10-01'], ['2027-10-01']]);
  });

  it('a body cannot name an organization, or change the one it is given', async () => {
    const t = await boot();
    await t.calendar('org_b', {});
    expect(await t.action(ask("{ from: '2027-10-01', through: '2027-10-01', organizationId: 'org_b' }"))).toMatchObject({
      code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining('organizationId'),
    });
    const edited = `ctx.user = { id: 'x', organizationId: 'org_b' }; if (ctx.session) ctx.session.organizationId = 'org_b'; ${ask("{ from: '2027-10-01', through: '2027-10-01' }")}`;
    expect((await t.action(edited)).days).toEqual([]);
    // Neither does a user's insert that names another organization on the record.
    const answers = t.hook(['beforeInsert'], "{ from: '2027-10-01', through: '2027-10-01' }");
    await t.e.insert('bwc_order', { title: 'x', organization_id: 'org_b' }, { context: ann } as any).catch(() => {});
    expect(answers[0]!.days).toEqual([]);
  });

  it('a batch hook reads for its records of one organization, and is refused for several', async () => {
    const t = await boot();
    const answers = t.hook(['afterInsert'], OCTOBER, { batch: true });
    const insert = (orgs: string[]) => t.e.insert('bwc_order', orgs.map((organization_id) => ({ title: 'x', organization_id })), { context: { isSystem: true } } as any);
    await insert(['org_a', 'org_a']);
    await insert(['org_a', 'org_b']);
    expect(answers[0]).toMatchObject({ days: OCTOBER_DAYS });
    expect(answers[1]).toMatchObject({ code: 'ERR_WORK_CALENDAR_UNRESOLVED', status: 400 });
  });

  it('refuses no default, an unknown code, and a job with no organization, with the service\'s code', async () => {
    const t = await boot();
    const none = await t.action(ask(OCTOBER), { userId: 'usr_cy', tenantId: 'org_c' });
    expect(none).toMatchObject({ code: 'ERR_WORK_CALENDAR_UNRESOLVED', status: 400, message: expect.stringContaining('default') });
    expect(await t.action(ask("{ from: '2027-01-04', through: '2027-01-04', calendar: 'nope' }"))).toMatchObject({
      code: 'ERR_WORK_CALENDAR_UNRESOLVED', status: 400, message: expect.stringContaining("'nope'"),
    });
    expect(await t.job(OCTOBER, undefined)).toMatchObject({ code: 'ERR_WORK_CALENDAR_UNRESOLVED', message: expect.stringContaining('organization') });
    for (const empty of ["''", 'null', 'undefined']) {
      expect((await t.action(ask(`{ from: '2027-10-09', through: '2027-10-09', calendar: ${empty} }`))).days).toEqual(['2027-10-09']);
    }
  });

  it('under `single` a job that declares no organization reads the one calendar there is', async () => {
    const t = await boot('single');
    expect((await t.job(OCTOBER, undefined)).days).toEqual(OCTOBER_DAYS);
  });

  it('a span past the maintained one is refused whole, and the error says from and through so the body can ask again', async () => {
    const t = await boot();
    const past = await t.action(ask("{ from: '2027-12-30', through: '2028-01-03' }"));
    expect(past).toMatchObject({
      code: 'ERR_WORK_CALENDAR_NOT_MAINTAINED', status: 400, maintained_from: '2027-01-01', maintained_through: '2027-12-31',
      message: expect.stringContaining('maintained from 2027-01-01 through 2027-12-31'),
    });
    expect(past.days).toBeUndefined();
    expect(await t.action(ask("{ from: '2026-12-31', through: '2027-01-04' }"))).toMatchObject({ code: 'ERR_WORK_CALENDAR_NOT_MAINTAINED' });
    const again = await t.action(`
      const span = { from: '2027-12-30', through: '2028-01-03' };
      try { return await ctx.workCalendar.workingDays(span); }
      catch (e) { return await ctx.workCalendar.workingDays({ from: span.from, through: e.maintained_through }); }`);
    expect(again.days).toEqual(['2027-12-30', '2027-12-31']);
  });

  it('refuses a day that is none, an inverted span and one over the limit, before any read', async () => {
    const t = await boot();
    for (const [input, says] of [
      ["{ from: '2027-02-30', through: '2027-03-01' }", 'there is no such day'],
      ["{ from: '2027-03-02', through: '2027-03-01' }", 'is before `from`'],
      ["{ from: '2027-03-01' }", 'through'],
      ['undefined', 'input it does not take'],
      ["{ from: '2027-01-01', through: '2032-01-02' }", `is ${BODY_WORKING_DAYS_SPAN_LIMIT + 1} days, and one call covers at most ${BODY_WORKING_DAYS_SPAN_LIMIT}`],
    ] as const) {
      expect(await t.action(ask(input)), input).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining(says) });
    }
    expect(t.reads).toEqual([]);
    await t.calendar('org_five', { maintained_through: '2032-01-01' });
    expect((await t.action(ask("{ from: '2027-01-01', through: '2032-01-01' }"), { userId: 'u', tenantId: 'org_five' })).days).toHaveLength(1305);
  });

  it('inside a transaction: a hook of the write reads the days, and the body\'s own ctx.api.transaction is told to read them before it', async () => {
    const t = await boot();
    const answers = t.hook(['beforeInsert', 'afterInsert'], OCTOBER);
    // The engine's own transaction, and the handle of a body's transaction: one connection, nothing cached.
    await t.e.transaction(async (trx: any) => { await t.e.insert('bwc_order', { title: 'x' }, { context: trx } as any); }, ann);
    t.service.invalidate();
    await t.action("await ctx.api.transaction(async () => { await ctx.api.object('bwc_order').insert({ title: 'y' }); });");
    expect(answers.map((a) => a.days)).toEqual([OCTOBER_DAYS, OCTOBER_DAYS, OCTOBER_DAYS, OCTOBER_DAYS]);
    const onRead = t.hook(['beforeFind'], OCTOBER, { name: 'on_read' });
    t.service.invalidate();
    await t.action("await ctx.api.transaction(async () => { await ctx.api.object('bwc_order').find({}); });");
    expect(onRead.map((a) => a.days)).toEqual([OCTOBER_DAYS]);

    t.service.invalidate();
    const inside = await t.action(`return await ctx.api.transaction(async () => {${ask(OCTOBER)}});`);
    expect(inside).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, message: expect.stringContaining('Call it before the transaction starts') });
  });

  it('an action beside a transaction its host holds, and a hook on the calendar\'s own read, are refused at once instead of waiting', async () => {
    const t = await boot();
    const held = await t.e.createContext(ann as any).beginTransaction();
    expect(held, 'precondition: the driver opens transactions').not.toBeNull();
    const beside = await t.action(ask(OCTOBER), { ...ann, transaction: held!.handle });
    await t.e.createContext(ann as any).rollbackTransaction(held!.handle);
    expect(beside).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409, message: expect.stringContaining('cannot join') });

    const everywhere = t.hook(['beforeFind'], OCTOBER, { name: 'on_any', object: '*' });
    await t.e.find('sys_work_calendar', {}, { context: { isSystem: true } } as any);
    expect(everywhere).toEqual([expect.objectContaining({ code: 'RESOURCE_CONFLICT', message: expect.stringContaining('wait for itself') })]);
  });

  it('an action that read the days and then ran out of time is told that nothing it did was saved', async () => {
    await expect(new QuickJSScriptRunner().runScript(
      { language: 'js', source: `await ctx.workCalendar.workingDays(${OCTOBER}); for (;;) {}`, capabilities: ['calendar.read'] },
      { input: {}, workCalendar: { workingDays: async () => ({ days: [] }) } },
      { origin: { kind: 'action', name: 'plan' }, timeoutMs: 400 },
    )).rejects.toMatchObject({ code: 'ACTION_TIMED_OUT' });
  });

  it('a host with no calendar service says so', async () => {
    const t = await boot();
    const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: t.e, appId: 'bwc' } as any)({
      name: 'plan', object: 'bwc_order', type: 'script', body: { language: 'js', source: ask(OCTOBER), capabilities: ['calendar.read'] },
    } as any)!;
    expect(await handler({ object: 'bwc_order', params: {}, executionContext: { ...ann } } as any)).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
  });
});
