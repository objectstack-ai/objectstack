// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44702] The calendar feed of a personal view filtered by a field of a
 * related record, on the real engine and the real security plugin.
 *
 * A saved view names the field by its path (`account.industry`), and the engine
 * refuses a path, so the link was made and answered `404`. The feed asks the
 * condition as the list does and holds the records the data door answers for
 * it, as the link's owner. What the owner may not read of the related record
 * narrows the feed or ends it, and never widens it.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, resolveUserSecurityContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { authIdentityObjects } from './manifest.js';
import { createCalendarFeedRateLimiter } from './calendar-feed-rate-limit.js';
import {
  CALENDAR_FEED_CREATE_ROUTE,
  CALENDAR_FEED_READ_ROUTE,
  registerCalendarFeedRoutes,
  type CalendarFeedRoutesDeps,
} from './calendar-feed-routes.js';
import { readCalendarFeedEvents } from './calendar-feed-source.js';
import { InProcessCounterStore } from './rate-limit-storage.js';

const EVENT = 'cfr_event';
const ACCOUNT = 'cfr_account';
const CLOSED = 'cfr_closed';
const UNLISTED = 'cfr_unlisted';
const GONE = 'cfg_gone';
const GONE_PACKAGE = 'com.cfr.gone';
const ORG = 'org_cfr';
const NOW = new Date('2026-12-15T09:00:00.000Z');
const SYS = { context: { isSystem: true, tenantId: ORG } } as never;

const readAll = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const TARGETS = [CLOSED, UNLISTED, GONE];

/** What each owner may read beside the events. Each holds exactly this set. */
const OWNERS = {
  /** Every account and every field of it. */
  usr_cfr_all: { objects: { [ACCOUNT]: readAll } },
  /** No account of region HIDDEN. */
  usr_cfr_rows: {
    objects: { [ACCOUNT]: readAll },
    rowLevelSecurity: [{ name: 'cfr_account_region', object: ACCOUNT, operation: 'all', using: "record.region != 'HIDDEN'" }],
  },
  /** Accounts, but not their industry. */
  usr_cfr_field: { objects: { [ACCOUNT]: readAll }, fields: { [`${ACCOUNT}.industry`]: { readable: false, editable: false } } },
  /** No account at all. */
  usr_cfr_object: { objects: {} },
} as const;
type Owner = keyof typeof OWNERS;

const SETS = Object.entries(OWNERS).map(([owner, grant]) => PermissionSetSchema.parse({
  name: `set_${owner}`,
  label: `Set of ${owner}`,
  ...grant,
  objects: {
    [EVENT]: readAll,
    sys_personal_view: { ...readAll, allowCreate: true },
    ...Object.fromEntries(TARGETS.map((name) => [name, readAll])),
    ...grant.objects,
  },
}));

const text = { type: 'text' };
const related = (name: string, enable?: Record<string, unknown>) => ({
  name, label: name, sharingModel: 'public_read', ...(enable ? { enable } : {}), fields: { name: text, industry: text },
});

const OBJECTS = [
  ...authIdentityObjects,
  {
    name: ACCOUNT,
    label: 'Account',
    sharingModel: 'public_read',
    fields: {
      name: text,
      industry: text,
      region: text,
      tags: { type: 'multiselect', options: ['key', 'new', 'old'].map((value) => ({ value, label: value })) },
      since: { type: 'date' },
    },
  },
  related(CLOSED, { apiEnabled: false }),
  related(UNLISTED, { apiMethods: ['get'] }),
  {
    name: EVENT,
    label: 'Event',
    sharingModel: 'public_read',
    fields: {
      name: text,
      status: text,
      starts_at: { type: 'datetime' },
      labels: { type: 'multiselect', options: ['red', 'blue', 'green'].map((value) => ({ value, label: value })) },
      extra: { type: 'json' },
      account: { type: 'lookup', reference: ACCOUNT },
      partners: { type: 'lookup', reference: ACCOUNT, multiple: true },
      person: { type: 'lookup', reference: 'sys_user' },
      closed: { type: 'lookup', reference: CLOSED },
      unlisted: { type: 'lookup', reference: UNLISTED },
      gone: { type: 'lookup', reference: GONE },
    },
  },
];

const plugin = (name: string, init: (ctx: PluginContext) => Promise<void>, dependencies: string[] = []): Plugin =>
  ({ name, type: 'standard', version: '1.0.0', dependencies, init });

type Rule = { field: string; operator: string; value?: unknown };
const is = (field: string, value: unknown, operator = 'equals'): Rule => ({ field, operator, value });
const TECHNOLOGY = is('account.industry', 'technology');

describe('[#44702] the calendar feed of a view filtered by a field of a related record', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let sessionUser: string | undefined;
  type Handler = (req: unknown, res: unknown) => unknown;
  const routes = new Map<string, Handler>();

  async function call(method: string, route: string, req: Record<string, unknown>) {
    const answer: { status: number; body: any; sent?: string } = { status: 200, body: undefined };
    const res: any = {
      status(code: number) { answer.status = code; return res; },
      header() { return res; },
      json(body: unknown) { answer.body = body; },
      send(body: Uint8Array) { answer.sent = new TextDecoder().decode(body); },
    };
    await routes.get(`${method} ${route}`)!({ method, params: {}, query: {}, headers: {}, ...req }, res);
    return answer;
  }

  /**
   * Save the calendar as `owner`'s own view, subscribe to it, and read the link
   * as a calendar app does: the names of its events, or the refusal.
   */
  async function feedOf(owner: Owner, filter: unknown[]): Promise<string[] | string> {
    const view = await ql.insert('sys_personal_view', {
      object_name: EVENT,
      label: 'Mine',
      user_id: owner,
      config: {
        type: 'calendar',
        data: { provider: 'object', object: EVENT },
        columns: ['name'],
        calendar: { startDateField: 'starts_at', titleField: 'name' },
        filter,
      },
    }, { context: { isSystem: true, tenantId: ORG, attributedUserId: owner } } as never) as { id: string };
    sessionUser = owner;
    const made = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: view.id } });
    sessionUser = undefined;
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const token = String(made.body.data.url).split('/').at(-2)!;
    const read = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token } });
    if (read.status !== 200) return `${read.status} ${read.body?.error?.code}`;
    return [...read.sent!.matchAll(/^SUMMARY:(.*?)\r?$/gm)].map((m) => m[1]!).sort();
  }

  /** What the data door answers the list, asked in the form the console sends. */
  async function listOf(owner: Owner, filter: unknown): Promise<string[] | string> {
    const context = await resolveUserSecurityContext(ql as never, owner, { tenantId: ORG });
    try {
      const door = kernel.getService<any>('protocol');
      const answer = await door.findData({ object: EVENT, query: { filter }, context });
      return answer.records.map((row: any) => row.name).sort();
    } catch (err: any) {
      return `${err.status} ${err.code}`;
    }
  }

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(plugin('test.driver', async (ctx) => {
      ctx.registerService('driver.default', new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
    }));
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(plugin('test.objects', async (ctx) => {
      const manifest = ctx.getService<{ register(m: unknown): unknown }>('manifest');
      const base = { version: '1.0.0', type: 'plugin' };
      manifest.register({ ...base, id: 'com.cfr.app', namespace: 'cfr', name: 'Related filter fixture', objects: OBJECTS });
      manifest.register({ ...base, id: GONE_PACKAGE, namespace: 'cfg', name: 'A package switched off', objects: [related(GONE)] });
    }, ['com.objectstack.engine.objectql']));
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS] }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    vi.spyOn((ql as any).logger ?? console, 'warn').mockImplementation(() => undefined);

    await ql.insert('sys_organization', { id: ORG, name: ORG, slug: 'cfr' }, SYS);
    for (const id of Object.keys(OWNERS)) {
      await ql.insert('sys_user', { id, email: `${id}@cfr.example`, name: id, email_verified: true }, SYS);
      await ql.insert('sys_member', { organization_id: ORG, user_id: id, role: 'member' }, SYS);
      await ql.insert('sys_user_permission_set', { user_id: id, permission_set: `set_${id}` }, SYS);
    }
    const row = async (object: string, data: Record<string, unknown>) => String((await ql.insert(object, data, SYS) as { id: string }).id);
    const tech = await row(ACCOUNT, { name: 'T', industry: 'technology', region: 'NA', tags: ['key', 'new'], since: '2026-01-01' });
    const hidden = await row(ACCOUNT, { name: 'H', industry: 'technology', region: 'HIDDEN', tags: ['old'] });
    const retail = await row(ACCOUNT, { name: 'R', industry: 'retail', region: 'NA', tags: ['new'], since: '2026-06-01' });
    const blank = await row(ACCOUNT, { name: 'B', region: 'NA' });
    const targets = Object.fromEntries(await Promise.all(TARGETS.map(async (name) => [
      name.slice(name.indexOf('_') + 1), await row(name, { name: 'X', industry: 'technology' }),
    ])));
    const event = (name: string, account: string | undefined, status = 'open', rest: Record<string, unknown> = {}) =>
      row(EVENT, { name, status, starts_at: '2026-12-16T01:00:00.000Z', account, ...rest });
    await event('Tech', tech, 'open', { extra: { room: 'A' }, labels: ['red', 'green'], partners: [retail], person: 'usr_cfr_all', ...targets });
    await event('Tech closed', tech, 'closed');
    await event('Hidden', hidden);
    await event('Retail', retail, 'open', { labels: ['blue'] });
    await event('Blank', blank, 'open', { labels: ['green'] });
    await event('None', undefined);
    ql.registry.disablePackage(GONE_PACKAGE);

    const counters = new InProcessCounterStore();
    const limiter = createCalendarFeedRateLimiter({ counterStore: async () => counters });
    const mount = (method: string) => (path: string, handler: Handler) => routes.set(`${method} ${path}`, handler);
    registerCalendarFeedRoutes({ get: mount('GET'), post: mount('POST'), put: mount('PUT'), patch: mount('PATCH'), delete: mount('DELETE') } as never, {
      getEngine: () => ql as never,
      getServedRead: () => kernel.getService('protocol'),
      // As for an object of an installed package: the metadata service holds none of it.
      getMetadata: () => ({ get: async () => undefined }),
      getSettings: () => undefined,
      getI18n: () => undefined,
      getPublicOrigin: () => 'https://os.example',
      getAuth: () => ({
        api: {
          getSession: async () => (sessionUser
            ? { user: { id: sessionUser }, session: { id: `ses_${sessionUser}`, userId: sessionUser, activeOrganizationId: ORG } }
            : null),
        },
      }) as never,
      tenancy: undefined,
      resolveDeleteCaller: async () => undefined,
      getRateLimiter: () => limiter,
      now: () => NOW,
    } satisfies CalendarFeedRoutesDeps);
  }, 60_000);

  afterAll(async () => {
    await kernel?.shutdown?.();
  });

  const industry = (condition: unknown) => ['account', '=', { industry: condition }];

  it('serves the records the list shows', async () => {
    expect(await feedOf('usr_cfr_all', [TECHNOLOGY])).toEqual(['Hidden', 'Tech', 'Tech closed']);
    expect(await listOf('usr_cfr_all', industry('technology'))).toEqual(['Hidden', 'Tech', 'Tech closed']);
  });

  it.each<[string, unknown[], unknown, string[]]>([
    ['is not', [is('account.industry', 'technology', 'not_equals')], industry({ $ne: 'technology' }), ['Blank', 'Retail']],
    ['is any of', [is('account.industry', ['retail', 'other'], 'in')], industry({ $in: ['retail', 'other'] }), ['Retail']],
    ['contains', [is('account.industry', 'tail', 'contains')], industry({ $contains: 'tail' }), ['Retail']],
    ['is empty, with no value', [{ field: 'account.industry', operator: 'is_empty' }], industry({ $empty: true }), ['Blank']],
    ['before a date', [is('account.since', '2026-03-01', 'before')], ['account', '=', { since: { $lt: '2026-03-01' } }], ['Tech', 'Tech closed']],
    ['is any of, on a field that holds several values', [is('account.tags', ['key', 'old'], 'in')],
      ['or', ['account', '=', { tags: { $contains: 'key' } }], ['account', '=', { tags: { $contains: 'old' } }]], ['Hidden', 'Tech', 'Tech closed']],
    ['beside a rule on the object itself', [TECHNOLOGY, is('status', 'closed')],
      ['and', industry('technology'), ['status', '=', 'closed']], ['Tech closed']],
    ['two conditions on one related record', [TECHNOLOGY, is('account.region', 'NA')],
      ['and', industry('technology'), ['account', '=', { region: 'NA' }]], ['Tech', 'Tech closed']],
    ['in an any-of group', [{ or: [is('account.industry', 'retail'), is('status', 'closed')] }],
      ['or', industry('retail'), ['status', '=', 'closed']], ['Retail', 'Tech closed']],
  ])('%s: the same records as the list', async (_name, filter, asked, names) => {
    expect(await feedOf('usr_cfr_all', filter)).toEqual(names);
    expect(await listOf('usr_cfr_all', asked)).toEqual(names);
  });

  describe('the related record is read as the link\'s owner', () => {
    it('a related record the owner cannot see matches nothing', async () => {
      expect(await feedOf('usr_cfr_rows', [TECHNOLOGY])).toEqual(['Tech', 'Tech closed']);
      expect(await listOf('usr_cfr_rows', industry('technology'))).toEqual(['Tech', 'Tech closed']);
      // Control: the event itself is theirs to read.
      expect(await feedOf('usr_cfr_rows', [is('name', 'Hidden')])).toEqual(['Hidden']);
    });

    it.each<[string, Owner]>([
      ['a related field', 'usr_cfr_field'],
      ['the related object', 'usr_cfr_object'],
    ])('%s the owner may not read: the data door refuses the filter, and the link serves nothing', async (_name, owner) => {
      expect(await listOf(owner, industry('technology'))).toBe('403 PERMISSION_DENIED');
      expect(await feedOf(owner, [TECHNOLOGY])).toBe('404 RESOURCE_NOT_FOUND');
      // Control: this owner's calendar without the condition is served.
      expect(await feedOf(owner, [is('status', 'closed')])).toEqual(['Tech closed']);
    });

    it.each([
      ['closed to the data API', 'closed', '404 OBJECT_API_DISABLED'],
      ['that the data API does not list', 'unlisted', '405 OBJECT_API_METHOD_NOT_ALLOWED'],
      ['of a package that is switched off', 'gone', '404 OBJECT_PACKAGE_DISABLED'],
    ])('a related object %s: the data door refuses the filter, and the link serves nothing', async (_name, lookup, refusal) => {
      expect(await listOf('usr_cfr_all', [lookup, '=', { industry: 'technology' }])).toBe(refusal);
      expect(await feedOf('usr_cfr_all', [is(`${lookup}.industry`, 'technology')])).toBe('404 RESOURCE_NOT_FOUND');
    });
  });

  describe('every other condition is read as before', () => {
    it('rules and any-of groups', async () => {
      expect(await feedOf('usr_cfr_all', [is('status', 'closed')])).toEqual(['Tech closed']);
      expect(await feedOf('usr_cfr_all', [{ or: [is('name', 'Blank'), is('name', 'None')] }])).toEqual(['Blank', 'None']);
    });

    it('"is any of" on the object\'s own field that holds several values is membership, as the list asks it', async () => {
      expect(await feedOf('usr_cfr_all', [is('labels', ['red', 'blue'], 'in')])).toEqual(['Retail', 'Tech']);
      expect(await listOf('usr_cfr_all', ['or', ['labels', 'contains', 'red'], ['labels', 'contains', 'blue']])).toEqual(['Retail', 'Tech']);
      // On a field that holds one value it is asked as it is written.
      expect(await feedOf('usr_cfr_all', [is('status', ['closed', 'other'], 'in')])).toEqual(['Tech closed']);
    });

    // No door stores these shapes any more, so they are read here as a view already holds them.
    it('array elements are asked as they are written; an element nobody can read serves nothing', async () => {
      const ownerContext = await resolveUserSecurityContext(ql as never, 'usr_cfr_all', { tenantId: ORG });
      const eventsOf = async (filter: unknown[]) => (await readCalendarFeedEvents({
        view: { naming: { label: 'Mine', fallback: 'mine' }, objectName: EVENT, startDateField: 'starts_at', titleField: 'name', filter },
        engine: ql as never,
        metadata: undefined,
        ownerContext,
        now: NOW,
      }))?.map((event) => event.title).sort();
      expect(await eventsOf([['status', '=', 'closed']])).toEqual(['Tech closed']);
      expect(await eventsOf([['account', '=', { industry: 'retail' }]])).toEqual(['Retail']);
      expect(await eventsOf([{ account: { industry: 'retail' } }])).toBeUndefined();
      expect(await eventsOf([['status', '=', 'closed'], { or: [] }])).toBeUndefined();
    });

    it.each([
      ['a related field that does not exist', [is('account.nope', 'x')]],
      ['a key of the object\'s own JSON field, which this database does not filter by', [is('extra.room', 'A')]],
      ['two relationships', [is('account.owner.name', 'x')]],
      ['a field that holds several related records', [is('partners.industry', 'retail')]],
      ['a field of a person', [is('person.name', 'usr_cfr_all')]],
      ['a field of nothing', [is('nobody.industry', 'x')]],
      ['a field of nothing, beside one that can be read', [TECHNOLOGY, is('nobody.industry', 'x')]],
      ['a field of nothing, in an any-of group', [{ or: [is('status', 'open'), is('nobody.industry', 'x')] }]],
    ])('%s serves nothing, never the unfiltered calendar', async (_name, filter) => {
      expect(await feedOf('usr_cfr_all', filter)).toBe('404 RESOURCE_NOT_FOUND');
    });
  });
});
