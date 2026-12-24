// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0053 D-D1 items 11-18] A bare day is one day, whichever entry point asks.
//
// One organization, one rule that shows a member the records of day D, and four
// records around it. The member's records are read through every entry point a
// real boot serves, and each one must answer the same records:
//
//   - the REST data door, the reference the others are compared with;
//   - a flow run as the member, and a flow run as the system whose own filter
//     names the day;
//   - the member's calendar feed, read anonymously by its token;
//   - the download of a file attached to the record;
//   - a comment that mentions the member: withheld when they cannot read the
//     record;
//   - the explanation an administrator asks for about the member;
//   - a sharing rule whose criteria name the day, evaluated into stored shares.
//
// Asked east of UTC, west of UTC and on UTC. Each record sits so that the three
// days hold three different sets, so an entry point left on another day answers
// a different set.
//
// A relative day (`{today}`) is asked where a stored filter can hold one: a
// view behind the calendar feed and a flow. The zone is one whose calendar is
// on another day than UTC's at the moment the test runs.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { defineStack } from '@objectstack/spec';
import type { Flow } from '@objectstack/spec/automation';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const SYS = { isSystem: true } as const;
const EVENT = 'ode_event';
const SHARED = 'ode_shared';
const TODAY = 'ode_today';
const EMAIL = 'ode-bob@verify.test';

/** Day D: three days ahead, inside the calendar feed's window. */
const D0 = Date.parse(`${new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
const D = new Date(D0).toISOString().slice(0, 10);
const at = (hours: number) => new Date(D0 + hours * 3_600_000).toISOString();

/** Each record's instant, in hours from D's midnight UTC. */
const RECORDS = { eastern: -6, noon: 12, evening: 20, western: 26 } as const;
type Name = keyof typeof RECORDS;
const NAMES = Object.keys(RECORDS) as Name[];

/** Which records day D holds, per organization zone. */
const DAYS: ReadonlyArray<[zone: string, expected: Name[]]> = [
  ['Asia/Shanghai', ['eastern', 'noon']],
  ['America/New_York', ['evening', 'noon', 'western']],
  ['UTC', ['evening', 'noon']],
];

const fields = {
  name: Field.text({ label: 'Name', required: true }),
  starts_at: Field.datetime({ label: 'Starts' }),
};

const Event = ObjectSchema.create({
  name: EVENT, label: 'Event', pluralLabel: 'Events', sharingModel: 'public_read_write',
  enable: { files: true, feeds: true },
  fields,
  listViews: {
    calendar: {
      label: 'Calendar', type: 'calendar', data: { provider: 'object', object: EVENT }, columns: ['name'],
      calendar: { startDateField: 'starts_at', titleField: 'name' },
    },
  },
} as never);

const Shared = ObjectSchema.create({
  name: SHARED, label: 'Shared event', pluralLabel: 'Shared events', sharingModel: 'private', fields,
} as never);

const ofToday = { starts_at: { $gte: '{today}', $lte: '{today}' } };

const Today = ObjectSchema.create({
  name: TODAY, label: 'Event of today', pluralLabel: 'Events of today', sharingModel: 'public_read_write', fields,
  listViews: {
    calendar: {
      label: 'Calendar', type: 'calendar', data: { provider: 'object', object: TODAY }, columns: ['name'],
      calendar: { startDateField: 'starts_at', titleField: 'name' },
      filter: [
        { field: 'starts_at', operator: 'greater_than_or_equal', value: '{today}' },
        { field: 'starts_at', operator: 'less_than_or_equal', value: '{today}' },
      ],
    },
  },
} as never);

/** start → get_record (all rows the run's identity reads under `filter`) → end. */
const readFlow = (name: string, runAs: 'user' | 'system', filter: Record<string, unknown>, objectName = EVENT): Flow => ({
  name, label: name, type: 'autolaunched', runAs,
  variables: [{ name: 'found', type: 'text', isOutput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'get', type: 'get_record', label: 'Get events', config: { objectName, filter, limit: 50, outputVariable: 'found' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'get' }, { id: 'e2', source: 'get', target: 'end' }],
} as unknown as Flow);

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.organization-day', namespace: 'ode', version: '0.0.0', type: 'app',
    name: 'Organization Day Fixture', description: 'One event object with a rule that names a day.',
  },
  objects: [Event, Shared, Today],
  flows: [
    readFlow('ode_read_as_user', 'user', { name: { $in: NAMES } }),
    readFlow('ode_read_as_system', 'system', { starts_at: { $gte: D, $lte: D } }),
    readFlow('ode_today_as_user', 'user', ofToday, TODAY),
    readFlow('ode_today_as_system', 'system', ofToday, TODAY),
  ],
});

/** Reads everything the fixture's entry points need, and only day D's events. */
const daySet = PermissionSetSchema.parse({
  name: 'ode_day', label: 'Day D events',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true } },
  rowLevelSecurity: [{
    name: 'ode_day_rule', object: EVENT, operation: 'all', using: `starts_at >= '${D}' && starts_at <= '${D}'`,
  }],
});

describe('a bare day is the organization\'s day at every entry point', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let bob: string;
  let bobId: string;
  let rootDir: string;
  let feedPath: string;
  let sharingRuleId: string;
  const eventId = {} as Record<Name, string>;
  const fileId = {} as Record<Name, string>;

  const json = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const text = await res.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* the text still reports */ }
    return { status: res.status, text, body: parsed };
  };
  const must = async (...args: Parameters<typeof json>) => {
    const answer = await json(...args);
    expect(answer.status, `${args[1]} ${args[2]}: ${answer.text}`).toBeLessThan(300);
    return answer.body;
  };
  const namesOf = (rows: any): string[] => (Array.isArray(rows) ? rows : []).map((r) => String(r.name)).sort();
  const listed = async (object: string) => {
    const body = await must(bob, 'GET', `/data/${object}`);
    return namesOf(body.records ?? body.data);
  };
  /** The records for which `admits` answers true, asked one by one. */
  const namesWhere = async (admits: (name: Name) => Promise<boolean>) => {
    const out: string[] = [];
    for (const name of NAMES) if (await admits(name)) out.push(name);
    return out.sort();
  };
  const setZone = async (timezone: string) => {
    const res = await stack.raw('/api/settings/localization', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
      body: JSON.stringify({ timezone }),
    });
    expect(res.status, await res.text()).toBe(200);
  };

  const runAsMember = async (flow: string) =>
    namesOf((await must(bob, 'POST', `/automation/${flow}/trigger`, {})).data?.output?.found);
  const runAsSystem = async (flow: string) => {
    const automation = stack.kernel.getService('automation') as IAutomationService;
    const run = await automation.execute(flow, { userId: bobId, tenantId: await orgOf(bobId) });
    expect(run.success, JSON.stringify(run)).toBe(true);
    return namesOf((run.output as { found?: unknown } | undefined)?.found);
  };
  const feedOf = async (object: string) => {
    const feed = await must(bob, 'POST', '/calendar-feeds', { object, view: 'calendar' });
    return `/calendar-feeds/${/\/calendar-feeds\/([^/]+)\//.exec(String(feed.data.url))![1]}/calendar.ics`;
  };
  const fed = async (path: string) => {
    const res = await stack.api(path);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return [...text.matchAll(/^SUMMARY:(\w+)/gm)].map((match) => match[1]).sort();
  };

  /** Every entry point, each answering the names the member reaches through it. */
  const ENTRY_POINTS: Record<string, () => Promise<string[]>> = {
    'a flow run as the member': () => runAsMember('ode_read_as_user'),
    'a flow run as the system': () => runAsSystem('ode_read_as_system'),
    'the calendar feed': () => fed(feedPath),
    'a file download': () => namesWhere(async (name) => {
      const { status, text } = await json(bob, 'GET', `/storage/files/${fileId[name]}/url`);
      expect([200, 403], text).toContain(status);
      return status === 200;
    }),
    'a mention': () => namesWhere(async (name) => {
      const body = await must(admin, 'POST', '/data/sys_comment', {
        thread_id: `${EVENT}:${eventId[name]}`, body: 'see this', mentions: JSON.stringify([bobId]),
      });
      return !JSON.stringify(body.withheldMentions ?? body.data?.withheldMentions ?? []).includes(bobId);
    }),
    'an explanation about the member': () => namesWhere(async (name) => {
      const body = await must(admin, 'POST', '/security/explain', { object: EVENT, operation: 'read', userId: bobId, recordId: eventId[name] });
      return (body.data ?? body).record?.visible === true;
    }),
    'a sharing rule': async () => {
      await must(admin, 'POST', `/sharing/rules/${sharingRuleId}/evaluate`, {});
      return listed(SHARED);
    },
  };
  const orgOf = async (userId: string) =>
    String((await ql.findOne('sys_member', { where: { user_id: userId }, context: SYS }))?.organization_id);

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'organization-day-'));
    stack = await bootStack(fixture as never, {
      automation: true,
      orgContext: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, daySet] }),
      extraPlugins: [
        new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
        new AuditPlugin(),
      ],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    admin = await stack.signIn();
    bob = await stack.signUp(EMAIL, undefined, 'Bob');
    bobId = String((await ql.findOne('sys_user', { where: { email: EMAIL }, context: SYS }))?.id);
    expect(await catalogPermissionSet(ql, daySet.name), 'the set is served by the catalog').toBeTruthy();
    await ql.insert('sys_user_permission_set', { user_id: bobId, permission_set: daySet.name }, { context: SYS });

    for (const name of NAMES) {
      const starts_at = at(RECORDS[name]);
      const created = await must(admin, 'POST', `/data/${EVENT}`, { name, starts_at });
      eventId[name] = String(created.id ?? created.record?.id);
      await must(admin, 'POST', `/data/${SHARED}`, { name, starts_at });
      // Attached by the administrator, so the member reaches it through the record alone.
      const presigned = (await must(admin, 'POST', '/storage/upload/presigned', { filename: `${name}.txt`, mimeType: 'text/plain', size: 5, scope: 'attachments' })).data;
      const put = await stack.raw(String(presigned.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
        method: 'PUT', headers: presigned.headers ?? { 'content-type': 'text/plain' }, body: 'hello',
      });
      expect(put.status).toBeLessThan(300);
      fileId[name] = String(presigned.fileId);
      await must(admin, 'POST', '/storage/upload/complete', { fileId: fileId[name], attachTo: { parentObject: EVENT, parentId: eventId[name] } });
    }

    feedPath = await feedOf(EVENT);
    const rule = await must(admin, 'POST', '/sharing/rules', {
      name: 'ode_day_share', label: 'Day D to the member', object: SHARED, recipientType: 'user', recipientId: bobId,
      criteria: { starts_at: { $gte: D, $lte: D } }, accessLevel: 'read',
    });
    sharingRuleId = String(rule.id ?? rule.data?.id);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (rootDir) rmSync(rootDir, { recursive: true, force: true });
  });

  it.each(DAYS)('%s: every entry point answers the records of that day', async (zone, expected) => {
    await setZone(zone);
    expect(await listed(EVENT), 'the REST data door').toEqual(expected);
    const answers: Record<string, string[]> = {};
    for (const [entry, ask] of Object.entries(ENTRY_POINTS)) answers[entry] = await ask();
    expect(answers).toEqual(Object.fromEntries(Object.keys(ENTRY_POINTS).map((entry) => [entry, expected])));
  }, 120_000);

  it('a relative day is the organization\'s today, also while UTC is on another day', async () => {
    // One of the two is always on another calendar day than UTC.
    await setZone(new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago');
    const now = Date.now();
    for (const [name, days] of [['yesterday', -1], ['now', 0], ['tomorrow', 1]] as const) {
      await must(admin, 'POST', `/data/${TODAY}`, { name, starts_at: new Date(now + days * 86_400_000).toISOString() });
    }
    const list = await must(bob, 'GET', `/data/${TODAY}?filter=${encodeURIComponent(JSON.stringify(ofToday))}`);
    expect({
      'the REST data door': namesOf(list.records ?? list.data),
      'a flow run as the member': await runAsMember('ode_today_as_user'),
      'a flow run as the system': await runAsSystem('ode_today_as_system'),
      'the calendar feed': await fed(await feedOf(TODAY)),
    }).toEqual({
      'the REST data door': ['now'],
      'a flow run as the member': ['now'],
      'a flow run as the system': ['now'],
      'the calendar feed': ['now'],
    });
  }, 120_000);
});
