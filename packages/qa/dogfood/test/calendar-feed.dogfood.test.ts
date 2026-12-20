// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The calendar feed, `GET /api/v1/calendar-feeds/:token/calendar.ics`
// (#39920): a calendar app polls it with no session and no key, the token in
// the path is the whole credential, and the answer is one calendar view's
// events read AS THE LINK'S OWNER.
//
// ## What is pinned here
//
// One real org-bound boot (the real Hono app, better-auth sign-ups, the real
// SecurityPlugin with the shipped baseline plus the fixture's sets, the real
// AuthPlugin and its calendar doors, the SQLite driver). The links are made
// through the create door at HTTP by a signed-in member, and every feed read
// is an anonymous request at the literal wire path:
//
//   - the owner's readable events in the window are served as text/calendar
//     (a string body went out as text/html on the Hono adapter until the
//     feed was sent as bytes: this file is where that was measured);
//   - a record the owner's row scope hides is not in the feed (an
//     administrator's link over the same view is answered it, so the record is
//     in the window and only the owner's scope keeps it out);
//   - a field the owner cannot read is not in the feed (a view titled by that
//     field answers its events with no title);
//   - a token no link carries, the token a reset replaced and a deleted
//     link's token each answer the same 404, and the reset's new token serves.
//
// Fixtures are synthetic.
//
// It is the end-to-end proof of the HIGH_RISK row `calendar-feed-doors` in
// `authz-conformance.matrix.ts` (listed in HIGH_RISK in
// `authz-conformance.test.ts`), which names this file as its `proof`.
//
// The authorization conformance matrix row this file proves (the
// `authz-row:` line below is the row id, read by `authz-conformance.test.ts`):
// authz-row: calendar-feed-doors

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const SYS = { isSystem: true } as const;
const EVENT = 'cfd_event';
const DAY = 86_400_000;

/** A calendar list view over the event object, titled by `titleField`. */
const calendarView = (label: string, titleField: string) => ({
  label,
  type: 'calendar',
  data: { provider: 'object', object: EVENT },
  columns: [titleField],
  calendar: { startDateField: 'starts_at', endDateField: 'ends_at', titleField },
});

const CfdEvent = ObjectSchema.create({
  name: EVENT,
  label: 'Feed Event',
  pluralLabel: 'Feed Events',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    region: Field.text({ label: 'Region' }),
    secret: Field.text({ label: 'Secret' }),
    starts_at: Field.datetime({ label: 'Starts' }),
    ends_at: Field.datetime({ label: 'Ends' }),
  },
  listViews: {
    calendar: calendarView('Calendar', 'name'),
    secret_calendar: calendarView('Secret calendar', 'secret'),
    reset_calendar: calendarView('Reset calendar', 'name'),
  },
} as never);

const feedStack = defineStack({
  manifest: {
    id: 'com.dogfood.calendar-feed',
    namespace: 'cfd',
    version: '0.0.0',
    type: 'app',
    name: 'Calendar Feed Fixture',
    description: 'One event object with two calendar views, for the calendar subscription feed.',
  },
  objects: [CfdEvent],
});

/** Reads the events outside region HIDDEN, and may not read `secret`. */
const cfdScopedSet: PermissionSet = PermissionSetSchema.parse({
  name: 'cfd_scoped',
  label: 'Calendar feed fixture — row-scoped event read',
  objects: { [EVENT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
  fields: { [`${EVENT}.secret`]: { readable: false, editable: false } },
  rowLevelSecurity: [{ name: 'cfd_event_region', object: EVENT, operation: 'all', using: "record.region != 'HIDDEN'" }],
});

describe('GET /calendar-feeds/:token/calendar.ics — at HTTP, anonymous, read as the link\'s owner', () => {
  let stack: VerifyStack;
  let ql: any;
  const tok: Record<string, string> = {};

  /** Make a link through the create door as `who`; answers its id and raw token. */
  const makeLink = async (who: string, view: string): Promise<{ id: string; token: string }> => {
    const res = await stack.apiAs(tok[who], 'POST', '/calendar-feeds', { object: EVENT, view });
    const json: any = await res.json().catch(() => ({}));
    expect(res.status, JSON.stringify(json)).toBe(201);
    return { id: String(json.data.id), token: tokenOf(String(json.data.url)) };
  };
  const tokenOf = (url: string) => {
    const match = /\/calendar-feeds\/([^/]+)\/calendar\.ics$/.exec(url);
    expect(match, url).toBeTruthy();
    return match![1];
  };
  /** The feed, read with no credential at all. */
  const feed = async (token: string) => {
    const res = await stack.api(`/calendar-feeds/${token}/calendar.ics`);
    return { status: res.status, type: res.headers.get('content-type') ?? '', body: await res.text() };
  };

  beforeAll(async () => {
    stack = await bootStack(feedStack as never, {
      security: new SecurityPlugin({
        // No fallback set: Bob holds exactly the row-scoped set granted below.
        defaultPermissionSets: [...securityDefaultPermissionSets, cfdScopedSet],
      }),
      orgContext: true,
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    tok.admin = await stack.signIn();
    const email = 'cfd-bob@verify.test';
    tok.bob = await stack.signUp(email, undefined, 'Bob');
    const bob = String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id);
    expect(await catalogPermissionSet(ql, cfdScopedSet.name), 'cfd_scoped is served by the security catalog').toBeTruthy();
    await ql.insert('sys_user_permission_set', { user_id: bob, permission_set: cfdScopedSet.name }, { context: SYS });

    // Three events in the window; E3 is in the region Bob cannot read.
    const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
    for (const [name, region, secret, days] of [
      ['Event E1', 'NA', 'S-E1', 1], ['Event E2', 'EU', 'S-E2', 2], ['Event E3', 'HIDDEN', 'S-E3', 3],
    ] as const) {
      await ql.insert(EVENT, { name, region, secret, starts_at: at(days), ends_at: at(days + 0.05) }, { context: SYS });
    }
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it("serves the owner's readable events as text/calendar, and not a record the owner's row scope hides", async () => {
    const bobs = await makeLink('bob', 'calendar');
    const answer = await feed(bobs.token);
    expect(answer.status, answer.body).toBe(200);
    expect(answer.type).toMatch(/^text\/calendar/);
    expect(answer.body).toContain('BEGIN:VCALENDAR');
    expect(answer.body).toContain('SUMMARY:Event E1');
    expect(answer.body).toContain('SUMMARY:Event E2');
    expect(answer.body).not.toContain('Event E3');

    // Control: the administrator's link over the same view is answered E3, so
    // the record is in the window and only Bob's scope keeps it out.
    const admins = await makeLink('admin', 'calendar');
    expect((await feed(admins.token)).body).toContain('SUMMARY:Event E3');
  });

  it('a field the owner cannot read is not in the feed', async () => {
    const bobs = await makeLink('bob', 'secret_calendar');
    const answer = await feed(bobs.token);
    expect(answer.status, answer.body).toBe(200);
    expect(answer.body).toContain('BEGIN:VEVENT');
    expect(answer.body).not.toContain('S-E1');
    expect(answer.body).not.toContain('S-E2');

    // Control: the administrator reads the field, so the view does carry it.
    const admins = await makeLink('admin', 'secret_calendar');
    expect((await feed(admins.token)).body).toContain('SUMMARY:S-E1');
  });

  it('a made-up token, the token a reset replaced and a deleted link each answer the same 404; the new token serves', async () => {
    const madeUp = await feed('osc_madeup_0000000000000000000000000000');
    expect(madeUp.status).toBe(404);
    expect(madeUp.body).not.toContain('VCALENDAR');

    const first = await makeLink('bob', 'reset_calendar');
    expect((await feed(first.token)).status).toBe(200);

    const reset = await stack.apiAs(tok.bob, 'POST', `/calendar-feeds/${first.id}/reset`, {});
    const resetJson: any = await reset.json().catch(() => ({}));
    expect(reset.status, JSON.stringify(resetJson)).toBe(200);
    const replaced = tokenOf(String(resetJson.data.url));
    expect(replaced).not.toBe(first.token);
    const old = await feed(first.token);
    expect(old.status).toBe(404);
    expect(old.body).not.toContain('VCALENDAR');
    const served = await feed(replaced);
    expect(served.status, served.body).toBe(200);
    expect(served.body).toContain('SUMMARY:Event E1');

    const removed = await stack.apiAs(tok.bob, 'DELETE', `/calendar-feeds/${first.id}`);
    expect(removed.status, await removed.clone().text()).toBeLessThan(300);
    const gone = await feed(replaced);
    expect(gone.status).toBe(404);
    expect(gone.body).not.toContain('VCALENDAR');
  });
});
