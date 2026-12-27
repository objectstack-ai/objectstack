// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0053 D-D1 item 16] A time-relative sweep fires for the records of its
// organization's day, on the real engine and SQLite driver, with the zone set
// through the settings door an administrator uses.
//
// The sweep's clock is fixed at instants where the organization is on another
// calendar day than UTC. The records sit on both edges of that local day, on a
// `datetime` field and on a `date` field, so a sweep left on the UTC day
// launches a different set.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { TimeRelativeTrigger, type FlowTriggerBinding } from '@objectstack/trigger-schedule';
import { defineStack } from '@objectstack/spec';
import type { JobHandler } from '@objectstack/spec/contracts';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';

const OBJECT = 'trd_task';

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.time-relative-day', namespace: 'trd', version: '0.0.0', type: 'app',
    name: 'Time-relative Day Fixture', description: 'One object with a date and a date-time.',
  },
  objects: [ObjectSchema.create({
    name: OBJECT, label: 'Task', pluralLabel: 'Tasks', sharingModel: 'public_read_write',
    fields: {
      name: Field.text({ label: 'Name', required: true }),
      starts_at: Field.datetime({ label: 'Starts' }),
      due_on: Field.date({ label: 'Due' }),
    },
  } as never)],
});

/** Named by the value each record holds; a sweep answers the names it launched. */
const INSTANTS = [
  '2026-09-30T09:59:59.000Z', '2026-09-30T10:00:00.000Z', // Honolulu's 09-30 starts at 10:00Z
  '2026-10-01T09:59:59.000Z', '2026-10-01T10:00:00.000Z', // and ends here
  '2026-10-01T15:59:59.000Z', '2026-10-01T16:00:00.000Z', // Shanghai's 10-02 starts at 16:00Z
  '2026-10-02T15:59:59.000Z', '2026-10-02T16:00:00.000Z', // and ends here
];
const DATES = ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03'];

/** zone, the sweep's clock, and what "today" holds there. */
const CASES: ReadonlyArray<[zone: string, now: string, today: string, instants: string[]]> = [
  ['Asia/Shanghai', '2026-10-01T17:00:00.000Z', '2026-10-02', INSTANTS.slice(5, 7)],
  ['Pacific/Honolulu', '2026-10-01T08:00:00.000Z', '2026-09-30', INSTANTS.slice(1, 3)],
  ['UTC', '2026-10-01T17:00:00.000Z', '2026-10-01', INSTANTS.slice(2, 6)],
];

describe('a time-relative sweep fires for its organization\'s day', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  let priorSwitch: string | undefined;

  beforeAll(async () => {
    priorSwitch = process.env[SCHEDULED_WORK_ENV];
    process.env[SCHEDULED_WORK_ENV] = 'true';
    stack = await bootStack(fixture as never, { orgContext: true });
    ql = await stack.kernel.getServiceAsync('objectql');
    admin = await stack.signIn();
    const context = { isSystem: true };
    const user = await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, context });
    organization = String((await ql.findOne('sys_member', { where: { user_id: user.id }, context })).organization_id);
    const rows = [...INSTANTS.map((starts_at) => ({ name: starts_at, starts_at })), ...DATES.map((due_on) => ({ name: due_on, due_on }))];
    for (const row of rows) {
      const res = await stack.apiAs(admin, 'POST', `/data/${OBJECT}`, row);
      expect(res.status, await res.text()).toBeLessThan(300);
    }
  }, 240_000);

  afterAll(async () => {
    if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
    await stack?.stop();
  });

  /** The names one sweep at `now` launches a run for. */
  const swept = async (now: string, timeRelative: Record<string, unknown>, declares: { organization?: string }) => {
    const launched: string[] = [];
    let fire: JobHandler | undefined;
    const errors: string[] = [];
    const trigger = new TimeRelativeTrigger(
      () => ({ schedule: async (_name, _schedule, handler) => { fire = handler; }, cancel: async () => {} }),
      () => ql,
      { info: () => {}, debug: () => {}, warn: () => {}, error: (message: string) => { errors.push(message); } },
      () => new Date(now),
    );
    trigger.start(
      { flowName: 'trd_sweep', object: OBJECT, config: { timeRelative: { object: OBJECT, ...timeRelative } }, ...declares } as FlowTriggerBinding,
      async (ctx) => { launched.push(String((ctx.record as { name: string }).name)); },
    );
    await fire!({ jobId: 'tick' } as never);
    expect(errors).toEqual([]);
    return launched.sort();
  };

  it.each(CASES)('%s at %s: today is %s', async (timezone, now, today, instants) => {
    const res = await stack.raw('/api/settings/localization', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
      body: JSON.stringify({ timezone }),
    });
    expect(res.status, await res.text()).toBe(200);

    for (const declares of [{ organization }, {}]) {
      expect({
        'a date-time field': await swept(now, { dateField: 'starts_at', withinDays: 0 }, declares),
        'a date field': await swept(now, { dateField: 'due_on', withinDays: 0 }, declares),
        'a date field, one day ahead': await swept(now, { dateField: 'due_on', offsetDays: [1] }, declares),
      }).toEqual({
        'a date-time field': instants,
        'a date field': [today],
        'a date field, one day ahead': [DATES[DATES.indexOf(today) + 1]],
      });
    }
  }, 60_000);
});
