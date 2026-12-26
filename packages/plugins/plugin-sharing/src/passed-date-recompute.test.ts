// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The pass that follows a unit membership or position assignment date when it
 * passes with no write (`passed-date-recompute.ts`): both beginnings and ends,
 * the people of the rows and nobody else, a missed interval, a failure, a stop,
 * two nodes at once.
 *
 * The clock is the process clock, moved by `vi.setSystemTime`; timers stay real
 * because the database driver uses them.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PASSED_DATES_JOB_NAME,
  PASSED_DATES_CLOCK_ID,
  PASSED_DATES_CLOCK_OBJECT,
  PASSED_DATES_INTERVAL_MS,
  PASSED_DATES_OVERLAP_MS,
  PassedDateRecompute,
  type PassedDateRecomputeDeps,
} from './passed-date-recompute.js';
import { SharingServicePlugin } from './sharing-plugin.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { bootDatedUnits, DAY, SYSTEM, type DatedUnits } from './__tests__/unit-membership-dates.testkit.js';

const START = Date.parse('2026-03-02T08:00:00.000Z');
const HOUR = 3_600_000;
const at = (delta: number) => new Date(START + delta).toISOString();

let t: DatedUnits;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await t?.close();
});

const pass = (over: Partial<PassedDateRecomputeDeps> = {}) =>
  new PassedDateRecompute({ engine: t.ql as never, rules: t.rules, queues: t.queues, logger: { warn: vi.fn(), info: vi.fn() }, ...over });

/** The stored watermark, epoch ms. */
const watermark = async (): Promise<number | null> => {
  const [row] = (await t.ql.find(PASSED_DATES_CLOCK_OBJECT, { where: { id: PASSED_DATES_CLOCK_ID }, context: SYSTEM } as never)) as any[];
  return row ? new Date(row.last_swept_at).getTime() : null;
};

/**
 * Two people whose membership ends and two whose membership begins an hour from
 * the start, the same for a position, one person with no dates, and the boot's
 * passes done: the grants of today, and a first run that set the watermark.
 */
async function deployment() {
  t = await bootDatedUnits();
  for (const id of ['u_ends', 'u_begins', 'u_always']) await t.user(id, id === 'u_begins' ? null : 'bu_mid');
  await t.member('m1', 'u_ends', 'bu_mid', { effective_to: at(HOUR) });
  await t.member('m2', 'u_begins', 'bu_mid', { effective_from: at(HOUR) });
  await t.member('m3', 'u_always', 'bu_mid');
  await t.member('m4', 'u_low_ends', 'bu_low', { effective_to: at(HOUR) });
  await t.assignment('p1', 'u_post_ends', 'p_post', { valid_until: at(HOUR) });
  await t.assignment('p2', 'u_post_begins', 'p_post', { valid_from: at(HOUR) });
  await t.assignment('p3', 'u_queue_ends', 'p_queue', { valid_until: at(HOUR) });
  await t.evaluateAll();
  expect((await pass().run()).completed).toBe(true);
}

const BEFORE = [
  'u_always:queue', 'u_always:tree', 'u_always:unit',
  'u_ends:queue', 'u_ends:tree', 'u_ends:unit',
  'u_low_ends:tree', 'u_post_ends:post', 'u_queue_ends:queue',
];
const AFTER = [
  'u_always:queue', 'u_always:tree', 'u_always:unit',
  'u_begins:queue', 'u_begins:tree', 'u_begins:unit',
  'u_post_begins:post',
];

describe('a date that passes with no write', () => {
  it('takes the shared records of an end and gives those of a beginning, for units, positions and queues', async () => {
    await deployment();
    expect(await t.everyGrant()).toEqual(BEFORE);

    vi.setSystemTime(START + HOUR - 1);
    await pass().run();
    expect(await t.everyGrant()).toEqual(BEFORE); // not a moment early

    vi.setSystemTime(START + HOUR);
    const report = await pass().run();
    expect(await t.everyGrant()).toEqual(AFTER);
    expect(report).toMatchObject({ completed: true, failed: 0, people: 6, grantsCreated: 4, grantsRevoked: 6 });
    expect(await watermark()).toBe(START + HOUR);
  });

  it('equals evaluating every rule whole', async () => {
    await deployment();
    vi.setSystemTime(START + HOUR);
    await pass().run();
    const followed = await t.everyGrant();
    await t.evaluateAll();
    expect(await t.everyGrant()).toEqual(followed);
  });

  it('moves the primary unit with the membership', async () => {
    await deployment();
    vi.setSystemTime(START + HOUR);
    await pass().run();
    expect(await t.primaryUnitOf('u_ends')).toBeNull();
    expect(await t.primaryUnitOf('u_begins')).toBe('bu_mid');
    expect(await t.primaryUnitOf('u_always')).toBe('bu_mid');
  });

  it('recomputes the people of the rows and nobody else, and never a rule whole', async () => {
    await deployment();
    const asked = vi.spyOn(t.rules, 'reconcileRuleForUser');
    const whole = vi.spyOn(t.rules, 'evaluateRule');
    const retired = vi.spyOn(t.rules, 'revokeRuleGrantsForRetiredRecipients');
    vi.setSystemTime(START + HOUR);
    await pass().run();
    expect(whole).not.toHaveBeenCalled();
    expect(retired).not.toHaveBeenCalled();
    const pairs = asked.mock.calls.map(([rule, user]) => `${user}:${rule.name}`).sort();
    expect(new Set(pairs.map((p) => p.split(':')[0]))).toEqual(
      new Set(['u_ends', 'u_begins', 'u_low_ends', 'u_post_ends', 'u_post_begins', 'u_queue_ends']),
    );
    // The rule sharing to another unit is never asked about them.
    expect(pairs.some((p) => p.endsWith(':side'))).toBe(false);
    expect(pairs).toContain('u_low_ends:tree');
    expect(pairs).not.toContain('u_low_ends:unit');
  });

  it('takes nobody again once their date is behind the overlap', async () => {
    await deployment();
    vi.setSystemTime(START + HOUR);
    await pass().run();
    vi.setSystemTime(START + HOUR + PASSED_DATES_OVERLAP_MS + 1);
    await pass().run(); // looks behind the watermark, so it may still take them
    vi.setSystemTime(START + 2 * HOUR);
    await pass().run();
    vi.setSystemTime(START + 2 * HOUR + PASSED_DATES_INTERVAL_MS);
    expect(await pass().run()).toMatchObject({ completed: true, rows: 0, people: 0 });
  });

  it('leaves alone a rule of another organization', async () => {
    await deployment();
    await t.driver.create('sys_sharing_rule', {
      id: 'srule_b', organization_id: 'org_b', name: 'other', label: 'other', object_name: 'umd_doc',
      criteria_json: JSON.stringify({ topic: 'unit' }), recipient_type: 'business_unit', recipient_id: 'bu_mid',
      access_level: 'read', active: true, managed_by: 'admin', customized: false,
    } as never);
    const asked = vi.spyOn(t.rules, 'reconcileRuleForUser');
    vi.setSystemTime(START + HOUR);
    await pass().run();
    expect(asked.mock.calls.map(([rule]) => rule.name)).not.toContain('other');
  });

  it('takes people past one page', async () => {
    t = await bootDatedUnits();
    await pass().run();
    for (let i = 0; i < 620; i++) await t.member(`m${String(i).padStart(4, '0')}`, `u${i}`, 'bu_side', { effective_from: at(HOUR) });
    vi.setSystemTime(START + HOUR);
    expect(await pass().run()).toMatchObject({ completed: true, people: 620, grantsCreated: 620 });
  }, 60_000);
});

describe('nothing is lost', () => {
  it('a missed interval is caught up by the next run, however long it was', async () => {
    await deployment();
    vi.setSystemTime(START + 40 * DAY);
    await pass().run();
    expect(await t.everyGrant()).toEqual(AFTER);
    expect(await watermark()).toBe(START + 40 * DAY);
  });

  it('a person who fails holds the watermark, the others are done, and the next run takes the person again', async () => {
    await deployment();
    const real = t.rules.reconcileRuleForUser.bind(t.rules);
    const failing = vi.spyOn(t.rules, 'reconcileRuleForUser').mockImplementation(async (rule, user) => {
      if (user === 'u_ends') throw new Error('deadlock');
      return real(rule, user);
    });
    const warn = vi.fn();
    vi.setSystemTime(START + 3 * HOUR);
    const report = await pass({ logger: { warn } }).run();
    expect(report).toMatchObject({ completed: true, failed: 1 });
    expect(warn.mock.calls.some(([, meta]) => meta?.user === 'u_ends')).toBe(true);
    // Before the date that failed, not at the run's start.
    expect(await watermark()).toBe(START + HOUR - 1);
    expect(await t.sharedWith('u_begins')).toEqual(['queue', 'tree', 'unit']);
    expect(await t.sharedWith('u_ends')).toEqual(['queue', 'tree', 'unit']);

    failing.mockRestore();
    vi.setSystemTime(START + 30 * DAY);
    await pass().run();
    expect(await t.everyGrant()).toEqual(AFTER);
    expect(await watermark()).toBe(START + 30 * DAY);
  });

  it('a page that cannot be read leaves the watermark where it was', async () => {
    await deployment();
    let reads = 0;
    const engine = new Proxy(t.ql as any, {
      get: (target, key) => {
        if (key !== 'find') return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
        return async (object: string, query: any) => {
          if (object === 'sys_user_position' && query?.where?.$or && ++reads === 1) throw new Error('connection reset');
          return target.find(object, query);
        };
      },
    });
    const warn = vi.fn();
    vi.setSystemTime(START + HOUR);
    const recompute = pass({ engine, logger: { warn } });
    expect(await recompute.run()).toMatchObject({ completed: false });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await watermark()).toBe(START);

    vi.setSystemTime(START + HOUR + PASSED_DATES_INTERVAL_MS);
    expect(await recompute.run()).toMatchObject({ completed: true });
    expect(await t.everyGrant()).toEqual(AFTER);
  });

  it('a watermark that cannot be read is not a first run: nothing is done and nothing is recorded', async () => {
    await deployment();
    const engine = new Proxy(t.ql as any, {
      get: (target, key) => (key === 'find'
        ? async (object: string, query: any) => {
          if (object === PASSED_DATES_CLOCK_OBJECT) throw new Error('connection reset');
          return target.find(object, query);
        }
        : typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
    });
    vi.setSystemTime(START + HOUR);
    expect(await pass({ engine }).run()).toMatchObject({ completed: false, rows: 0 });
    expect(await watermark()).toBe(START);
  });

  it('a stop ends the run before its next person and leaves the watermark', async () => {
    await deployment();
    let asked = 0;
    vi.setSystemTime(START + HOUR);
    expect(await pass({ shouldStop: () => ++asked > 2 }).run()).toMatchObject({ completed: false });
    expect(await watermark()).toBe(START);
    await pass().run();
    expect(await t.everyGrant()).toEqual(AFTER);
  });

  it('while the rules cannot be listed whole, applies the dates to those it lists and leaves the watermark', async () => {
    await deployment();
    vi.setSystemTime(START + HOUR);
    expect(await pass({ everyRuleListed: () => false }).run()).toMatchObject({ completed: false });
    expect(await t.everyGrant()).toEqual(AFTER);
    expect(await watermark()).toBe(START);
  });

  it('a clock set back does not leave out the dates that pass again', async () => {
    await deployment();
    await t.ql.update(PASSED_DATES_CLOCK_OBJECT, { id: PASSED_DATES_CLOCK_ID, last_swept_at: at(10 * DAY) }, { context: SYSTEM } as never);
    await pass().run();
    expect(await watermark()).toBe(START);
    vi.setSystemTime(START + HOUR);
    await pass().run();
    expect(await t.everyGrant()).toEqual(AFTER);
  });
});

describe('the first run on a datastore', () => {
  it('withdraws what rows outside their dates still give, and re-derives nothing for the current ones', async () => {
    t = await bootDatedUnits();
    await t.user('u_ended', 'bu_mid');
    await t.member('m1', 'u_ended', 'bu_mid');
    await t.member('m2', 'u_future', 'bu_mid');
    await t.member('m3', 'u_current', 'bu_mid', { effective_from: at(-DAY) });
    await t.assignment('p1', 'u_post', 'p_post');
    await t.evaluateAll();
    // As an earlier version left it: the grants stand, the dates say otherwise.
    await t.driver.update('sys_business_unit_member', 'm1', { effective_to: at(-DAY) } as never);
    await t.driver.update('sys_business_unit_member', 'm2', { effective_from: at(DAY) } as never);
    await t.driver.update('sys_user_position', 'p1', { valid_until: at(-DAY) } as never);

    expect(await pass().run()).toMatchObject({ completed: true, people: 3, grantsCreated: 0 });

    expect(await t.everyGrant()).toEqual(['u_current:queue', 'u_current:tree', 'u_current:unit']);
    expect(await t.primaryUnitOf('u_ended')).toBeNull();
    expect(await watermark()).toBe(START);
  });

  it('leaves a cleared date open, whatever the store orders it before', async () => {
    t = await bootDatedUnits();
    await t.member('m1', 'u1', 'bu_mid');
    await t.driver.execute("UPDATE sys_business_unit_member SET effective_to = '' WHERE id = 'm1'");
    await t.evaluateAll();
    expect(await pass().run()).toMatchObject({ completed: true, people: 0 });
    expect(await t.sharedWith('u1')).toEqual(['queue', 'tree', 'unit']);
  });

  it('is repeated whole when a person failed in it', async () => {
    t = await bootDatedUnits();
    await t.member('m1', 'u1', 'bu_mid', { effective_to: at(-DAY) });
    vi.spyOn(t.rules, 'reconcileRuleForUser').mockRejectedValueOnce(new Error('deadlock'));
    expect(await pass().run()).toMatchObject({ completed: true, failed: 1 });
    expect(await watermark()).toBeNull();
    expect(await pass().run()).toMatchObject({ completed: true, failed: 0 });
    expect(await watermark()).toBe(START);
  });
});

describe('two nodes', () => {
  it('running at once converge on the same grants, one row each', async () => {
    await deployment();
    vi.setSystemTime(START + HOUR);
    await Promise.all([pass().run(), pass().run()]);
    expect(await t.everyGrant()).toEqual(AFTER);
    // A node may find a row the other just removed and keep the person for its
    // next run; no date is behind the watermark that neither applied.
    expect(await watermark()).toBeGreaterThanOrEqual(START + HOUR - 1);
    await pass().run();
    expect(await t.everyGrant()).toEqual(AFTER);
    expect(await watermark()).toBe(START + HOUR);
  });

  it('a tick that meets the run in flight on its own node joins it', async () => {
    await deployment();
    vi.setSystemTime(START + HOUR);
    const recompute = pass();
    const [first, second] = [recompute.run(), recompute.run()];
    expect(second).toBe(first);
    await first;
    expect(recompute.run()).not.toBe(first);
    await recompute.idle();
  });

  it('a host without the clock object keeps the watermark for the life of the process', async () => {
    await deployment();
    const engine = { find: t.ql.find.bind(t.ql), insert: t.ql.insert.bind(t.ql), update: t.ql.update.bind(t.ql) };
    const recompute = pass({ engine: engine as never });
    await recompute.run();
    vi.setSystemTime(START + HOUR);
    await recompute.run();
    expect(await t.everyGrant()).toEqual(AFTER);
    vi.setSystemTime(START + 2 * HOUR);
    await recompute.run();
    vi.setSystemTime(START + 3 * HOUR);
    expect(await recompute.run()).toMatchObject({ completed: true, rows: 0 });
    expect(await watermark()).toBe(START); // the stored one was never touched
  });
});

describe('the plugin', () => {
  /** The plugin started over the deployment, with or without a job service. */
  async function started(jobs?: Record<string, unknown>) {
    const hooks = new Map<string, Array<() => Promise<void>>>();
    const warn = vi.fn();
    const services: Record<string, unknown> = {
      objectql: t.ql, manifest: { register: vi.fn() }, tenancy: { posture: 'single' }, ...(jobs ? { job: jobs } : {}),
    };
    const ctx = {
      logger: { info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() },
      hook: (name: string, handler: () => Promise<void>) => { hooks.set(name, [...(hooks.get(name) ?? []), handler]); },
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`Service '${name}' not found`);
        return services[name];
      },
    };
    const plugin = new SharingServicePlugin();
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
    for (const handler of hooks.get('kernel:ready') ?? []) await handler();
    return { plugin, warnings: () => warn.mock.calls.map(([message]) => String(message)) };
  }

  it('schedules the pass on the job service, and takes it off when it is destroyed', async () => {
    await deployment();
    let tick: (() => Promise<void>) | undefined;
    const jobs = {
      schedule: vi.fn(async (_name: string, _schedule: unknown, handler: () => Promise<void>) => { tick = handler; }),
      cancel: vi.fn(async () => undefined),
    };
    const { plugin, warnings } = await started(jobs);
    expect(jobs.schedule).toHaveBeenCalledTimes(1);
    expect(jobs.schedule).toHaveBeenCalledWith(PASSED_DATES_JOB_NAME, { type: 'interval', intervalMs: PASSED_DATES_INTERVAL_MS }, expect.any(Function));
    expect(PASSED_DATES_INTERVAL_MS).toBeLessThanOrEqual(HOUR); // the documented bound on the delay
    expect(warnings().some((m) => m.includes('no job service'))).toBe(false);

    vi.setSystemTime(START + HOUR);
    await tick!();
    expect(await t.sharedWith('u_ends')).toEqual([]);
    expect(await t.sharedWith('u_begins')).toContain('unit');

    await plugin.destroy();
    expect(jobs.cancel).toHaveBeenCalledWith(PASSED_DATES_JOB_NAME);
  });

  /** The plugin on a job service whose schedule the test ticks. */
  async function ticking() {
    let handler: (() => Promise<unknown>) | undefined;
    const { plugin } = await started({
      schedule: vi.fn(async (_name: string, _schedule: unknown, given: () => Promise<unknown>) => { handler = given; }),
      cancel: vi.fn(async () => undefined),
    });
    /** One scheduled run: what a run that throws is recorded with, or what it answered. */
    const tick = () => handler!().catch((err: Error) => ({ failed: err.message }));
    return { plugin, tick };
  }

  /** `reconcileRuleForUser` fails for `users`; every one of them, unless told. */
  function failFor(...users: string[]) {
    const real = SharingRuleService.prototype.reconcileRuleForUser;
    return vi.spyOn(SharingRuleService.prototype, 'reconcileRuleForUser')
      .mockImplementation(async function (this: SharingRuleService, rule, user) {
        if (users.length === 0 || users.includes(user)) throw new Error(`deadlock on ${user}`);
        return real.call(this, rule, user);
      });
  }

  it('fails the job run while dates wait, with since when and for how many people, and succeeds once they are applied', async () => {
    await deployment();
    const { plugin, tick } = await ticking();
    vi.setSystemTime(START + HOUR);

    // Two people fail, one of them through a unit and through a position.
    await t.assignment('p4', 'u_ends', 'p_post', { valid_until: at(HOUR) });
    const failing = failFor('u_ends', 'u_low_ends');
    const waiting = { failed: expect.stringMatching(/^Waiting for 2 people since 2026-03-02 09:00 \(UTC\): /) };
    const said = await tick();
    expect(said).toEqual(waiting);
    expect(JSON.stringify(said)).not.toMatch(/u_ends|u_low_ends|deadlock/); // the log names them
    // Days later it is the same date that waits.
    vi.setSystemTime(START + 3 * DAY);
    expect(await tick()).toEqual(waiting);
    failing.mockRestore();

    expect(await tick()).toBeUndefined();
    expect(await t.sharedWith('u_ends')).toEqual([]);
    await plugin.destroy();
  });

  it('counts everybody when every person fails', async () => {
    await deployment();
    const { plugin, tick } = await ticking();
    vi.setSystemTime(START + HOUR);
    const failing = failFor();
    expect(await tick()).toEqual({ failed: expect.stringMatching(/^Waiting for 6 people since 2026-03-02 09:00 \(UTC\): /) });
    failing.mockRestore();
    expect(await tick()).toBeUndefined();
    await plugin.destroy();
  });

  it('a run that could not finish says since when, and does not guess how many', async () => {
    await deployment();
    const { plugin, tick } = await ticking();
    vi.setSystemTime(START + HOUR);
    const unread = vi.spyOn(SharingRuleService.prototype, 'listEveryRule').mockRejectedValue(new Error('connection reset'));
    expect(await tick()).toEqual({ failed: expect.stringMatching(/^Waiting since 2026-03-02 08:00 \(UTC\): the run could not finish\. /) });
    unread.mockRestore();
    expect(await tick()).toBeUndefined();
    await plugin.destroy();
  });

  it('on a first run that fails, says the date where one passed and none where none has', async () => {
    t = await bootDatedUnits();
    await t.member('m1', 'u_future', 'bu_mid', { effective_from: at(DAY) });
    const { plugin, tick } = await ticking();
    const failing = failFor();
    expect(await tick()).toEqual({ failed: expect.stringMatching(/^Waiting for 1 person: /) });
    await t.member('m2', 'u_ended', 'bu_mid', { effective_to: at(-DAY) });
    expect(await tick()).toEqual({ failed: expect.stringMatching(/^Waiting for 2 people since 2026-03-01 08:00 \(UTC\): /) });
    failing.mockRestore();
    const unread = vi.spyOn(SharingRuleService.prototype, 'listEveryRule').mockRejectedValue(new Error('connection reset'));
    expect(await tick()).toEqual({ failed: expect.stringMatching(/^Waiting: the run could not finish\. /) });
    unread.mockRestore();
    expect(await tick()).toBeUndefined();
    await plugin.destroy();
  });

  it('a run that the stopping server ended is not a failure of the job', async () => {
    await deployment();
    const { plugin, tick } = await ticking();
    vi.setSystemTime(START + HOUR);
    const run = tick();
    await plugin.destroy();
    expect(await run).toEqual({
      outcome: 'degraded',
      reason: expect.stringMatching(/^Waiting since 2026-03-02 08:00 \(UTC\): the server stopped during the run\. /),
    });
    expect(await watermark()).toBe(START);
  });

  it('says so when there is no job service to schedule it on', async () => {
    await deployment();
    const { warnings } = await started();
    expect(warnings().filter((m) => m.includes('no job service'))).toHaveLength(1);
  });
});
