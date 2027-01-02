// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39920] The calendar feed doors on the real engine and the real security
 * plugin: a link reads its view AS ITS OWNER, judged again on every read, and
 * every link that does not serve answers the same `404`.
 *
 * The refusal legs the card names, each with a test that fails without the
 * leg's check:
 *  - a token no link carries (made up, or replaced by a reset, or deleted);
 *  - the organization switched calendar subscriptions off;
 *  - the owner banned (a directory deactivation bans), or gone;
 *  - the owner no longer a member of the link's organization;
 *  - the owner held by an account-scope authentication policy;
 *  - a token minted in another organization reads that organization's view
 *    only as its owner there, never this one's records;
 *  - a record the owner cannot see, and a field the owner cannot read, are
 *    not in the feed;
 *  - a view that is no longer a calendar view, or that the `protocol`
 *    service does not serve: its package disabled, its audience not the
 *    owner's, or its read refused or failed.
 *
 * And the door's per-token budget: what spends it, what does not, and what is
 * answered past it.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { CALENDAR_FEED_RATE_LIMIT, createCalendarFeedRateLimiter, type CalendarFeedRateLimiter } from './calendar-feed-rate-limit.js';
import {
  CALENDAR_FEED_CREATE_ROUTE,
  CALENDAR_FEED_DELETE_ROUTE,
  CALENDAR_FEED_OBJECT,
  CALENDAR_FEED_READ_ROUTE,
  CALENDAR_FEED_RESET_ROUTE,
  CALENDAR_FEED_SETTINGS_ENABLED_KEY,
  CALENDAR_FEED_SETTINGS_NAMESPACE,
  generateCalendarFeedToken,
  hashCalendarFeedToken,
  readCalendarFeed,
  registerCalendarFeedRoutes,
  type CalendarFeedRoutesDeps,
} from './calendar-feed-routes.js';
import type { CalendarFeedMetadata, CalendarFeedServedRead } from './calendar-feed-source.js';
import { CALENDAR_FEED_OPEN_LABELS } from './calendar-feed-words.js';
import { InProcessCounterStore, type CounterStore } from './rate-limit-storage.js';
// The SSO discovery egress guard the auth manager loads with a dynamic import,
// paid here, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';

const EVENT = 'cfi_event';
const ORG = 'org_cfi';
const OTHER_ORG = 'org_cfi_other';
const ALICE = 'usr_cfi_alice';
const BOB = 'usr_cfi_bob';
const NOW = new Date('2026-12-15T09:00:00.000Z');
const SYS = { context: { isSystem: true, tenantId: ORG } } as const;

/** Members read and write events; the secret field is withheld from them. */
const APP_SET = PermissionSetSchema.parse({
  name: 'cfi_app_member',
  label: 'Calendar fixture member',
  objects: {
    [EVENT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
  },
  fields: {
    [`${EVENT}.secret_title`]: { readable: false, editable: false },
  },
});

/** Granted to Alice: the one capability a view's audience names that an owner here holds. */
const AUDIENCE_SET = PermissionSetSchema.parse({
  name: 'cfi_calendar_audience',
  label: 'Calendar fixture audience',
  objects: {},
  systemPermissions: ['cfi.calendar'],
});

/** The view the links read: a calendar view of the event object. */
const CALENDAR_VIEW = {
  type: 'calendar',
  data: { provider: 'object', object: EVENT },
  columns: ['name'],
  calendar: { startDateField: 'starts_at', endDateField: 'ends_at', titleField: 'name' },
};

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function objectsPlugin(): Plugin {
  return {
    name: 'test.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.calendar-feed',
        namespace: 'cfi',
        version: '1.0.0',
        type: 'plugin',
        name: 'Calendar feed fixture',
        objects: [
          ...authIdentityObjects,
          {
            name: EVENT,
            label: 'Event',
            sharingModel: 'private',
            fields: {
              name: { type: 'text', label: 'Name' },
              secret_title: { type: 'text', label: 'Secret title' },
              starts_at: { type: 'datetime', label: 'Starts' },
              ends_at: { type: 'datetime', label: 'Ends' },
              status: { type: 'text', label: 'Status' },
              stage: {
                type: 'select',
                label: 'Stage',
                options: [{ value: 'in_progress', label: 'In progress' }, { value: 'done', label: 'Done' }],
              },
            },
          },
        ],
      });
    },
  };
}

type Handler = (req: unknown, res: unknown) => unknown;

describe('the calendar feed reads a view as its owner, judged on every read', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  const settings = new Map<string, unknown>();
  let viewConfig: Record<string, unknown> = CALENDAR_VIEW;
  let sessionUser: { id: string; org: string; impersonatedBy?: string } | undefined;
  const routes = new Map<string, Handler>();
  let publicOrigin: string | undefined = 'https://os.example';
  /** The app's declared default language, as the `i18n` service answers it; none by default. */
  let appLocale: string | undefined;
  /** The translations the `i18n` service holds, by locale; an error where it cannot be read. */
  let translations: Record<string, unknown> | Error = {};
  /** The object arm of the metadata service, replaced where a test fails it. */
  const objectArm = { getObject: async (name: string): Promise<unknown> => ql.getSchema(name) };
  let metadataObjectArm: Partial<CalendarFeedMetadata> = objectArm;
  /** The `protocol` service; none by default, so the metadata service answers the view. */
  let servedRead: CalendarFeedServedRead | undefined;
  let clock = NOW;
  const suiteCounters = new InProcessCounterStore();
  const suiteLimiter = createCalendarFeedRateLimiter({ counterStore: async () => suiteCounters });
  let limiter: CalendarFeedRateLimiter = suiteLimiter;
  /** The auth service's per-user posture computation; none by default, as a service with no policy. */
  let authGates: ((userId: string, options?: { organizationId?: string }) => Promise<unknown[]>) | undefined;

  const deps = (): CalendarFeedRoutesDeps => ({
    getEngine: () => ql as never,
    getServedRead: () => servedRead,
    getMetadata: () => ({
      get: async (type: string, name: string) => (type === 'view' && name === `${EVENT}.calendar` ? { config: viewConfig } : undefined),
      ...metadataObjectArm,
    }),
    getSettings: () => ({
      get: async (namespace: string, key: string, options?: { tenantId?: string }) => {
        const value = settings.get(`${options?.tenantId}:${namespace}.${key}`);
        if (value instanceof Error) throw value;
        return value === undefined ? { value: true } : { value };
      },
    }),
    getI18n: () => ({
      getDefaultLocale: () => appLocale,
      getLocales: () => {
        if (translations instanceof Error) throw translations;
        return Object.keys(translations);
      },
      getTranslations: (locale: string) => (translations as Record<string, unknown>)[locale],
    }),
    getPublicOrigin: () => publicOrigin,
    getAuth: () => ({
      api: {
        getSession: async () => (sessionUser
          ? { user: { id: sessionUser.id }, session: { id: `ses_${sessionUser.id}`, userId: sessionUser.id, activeOrganizationId: sessionUser.org, ...(sessionUser.impersonatedBy ? { impersonatedBy: sessionUser.impersonatedBy } : {}) } }
          : null),
      },
      ...(authGates ? { resolveUserAuthGates: authGates } : {}),
    }) as never,
    tenancy: undefined,
    resolveDeleteCaller: async () => undefined,
    getRateLimiter: () => limiter,
    now: () => clock,
  });

  /** Make a link as the create door does: the row as the system, attributed to its owner. */
  async function link(owner: string, organizationId = ORG, extra: Record<string, unknown> = {}): Promise<{ raw: string; id: string }> {
    const token = generateCalendarFeedToken();
    const row = await ql.insert(CALENDAR_FEED_OBJECT, {
      user_id: owner,
      label: 'Team calendar',
      object_name: EVENT,
      view_source: 'package',
      view_name: 'calendar',
      record_url_base: 'https://os.example/apps/crm/cfi_event/record',
      token_prefix: token.prefix,
      token_hash: token.hash,
      ...extra,
    }, { context: { isSystem: true, attributedUserId: owner, tenantId: organizationId } } as never) as { id: string };
    return { raw: token.raw, id: String(row.id) };
  }

  const feed = async (raw: string) => {
    const answer = await readCalendarFeed(deps(), raw);
    if (answer && 'retryAfterSeconds' in answer) throw new Error('the link is over its budget');
    return answer;
  };

  async function call(method: string, route: string, req: Record<string, unknown>) {
    const answer: { status: number; body: any; headers: Record<string, string>; sent?: string; sentBytes?: boolean } = { status: 200, body: undefined, headers: {} };
    const res: any = {
      status(code: number) { answer.status = code; return res; },
      header(name: string, value: string) { answer.headers[name.toLowerCase()] = value; return res; },
      json(body: unknown) { answer.body = body; },
      // The feed is sent as bytes: a string would go out as `text/html` on the Hono adapter.
      send(body: string | Uint8Array) { answer.sentBytes = body instanceof Uint8Array; answer.sent = typeof body === 'string' ? body : new TextDecoder().decode(body); },
    };
    await routes.get(`${method} ${route}`)!({ method, params: {}, query: {}, headers: {}, ...req }, res);
    return answer;
  }

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, APP_SET, AUDIENCE_SET],
      fallbackPermissionSet: APP_SET.name,
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    vi.spyOn((ql as any).logger ?? console, 'warn').mockImplementation(() => undefined);

    for (const [id, slug] of [[ORG, 'cfi'], [OTHER_ORG, 'cfi-other']]) {
      await ql.insert('sys_organization', { id, name: id, slug }, SYS as never);
    }
    for (const id of [ALICE, BOB]) {
      await ql.insert('sys_user', { id, email: `${id}@cfi.example`, name: id, email_verified: true }, SYS as never);
      await ql.insert('sys_member', { organization_id: ORG, user_id: id, role: 'member' }, SYS as never);
    }
    await ql.insert('sys_member', { organization_id: OTHER_ORG, user_id: ALICE, role: 'member' }, { context: { isSystem: true, tenantId: OTHER_ORG } } as never);

    // Seeded as the system, owned by the member (the secret field is not theirs to write).
    const asUser = (userId: string, tenantId = ORG) => ({ context: { isSystem: true, tenantId, attributedUserId: userId } }) as never;
    // Alice's own events: one in the window, one long past, one with a secret title.
    await ql.insert(EVENT, { name: 'Standup', secret_title: 'S-ALICE-1', starts_at: '2026-12-16T01:00:00.000Z', ends_at: '2026-12-16T01:30:00.000Z', status: 'open', owner_id: ALICE }, asUser(ALICE));
    await ql.insert(EVENT, { name: 'Ancient', starts_at: '2025-01-01T01:00:00.000Z', status: 'open', owner_id: ALICE }, asUser(ALICE));
    // Bob's private event, which Alice cannot see.
    await ql.insert(EVENT, { name: 'Bob private', secret_title: 'S-BOB-1', starts_at: '2026-12-17T01:00:00.000Z', status: 'open', owner_id: BOB }, asUser(BOB));
    // An event in the other organization.
    await ql.insert(EVENT, { name: 'Other org event', starts_at: '2026-12-18T01:00:00.000Z', status: 'open', owner_id: ALICE }, asUser(ALICE, OTHER_ORG));

    const server = {
      get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
      post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
      put: (p: string, h: Handler) => routes.set(`PUT ${p}`, h),
      patch: (p: string, h: Handler) => routes.set(`PATCH ${p}`, h),
      delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    registerCalendarFeedRoutes(server as never, deps());
  });

  afterAll(async () => {
    await kernel?.shutdown?.();
  });

  it('serves the owner\'s events in the window, with stable ids and the record link', async () => {
    const { raw } = await link(ALICE);
    const answer = await feed(raw);
    expect(answer).toBeDefined();
    const body = answer!.body;
    expect(body).toContain('SUMMARY:Standup');
    expect(body).toContain('DTSTART:20261216T010000Z');
    expect(body).toContain('DTEND:20261216T013000Z');
    expect(body).toMatch(/UID:[^\r\n]+\.cfi_event@objectstack/);
    expect(body).toContain('https://os.example/apps/crm/cfi_event/record/');
    expect(body).not.toContain('Ancient');
    expect(await feed(raw)).toEqual(answer);
  });

  it('a record the owner cannot see is not in the feed', async () => {
    const { raw } = await link(ALICE);
    const body = (await feed(raw))!.body;
    expect(body).not.toContain('Bob private');
    // Bob's own link reads Bob's event, so the row is in the window.
    const bobs = await link(BOB);
    expect((await feed(bobs.raw))!.body).toContain('SUMMARY:Bob private');
  });

  it('a field the owner cannot read is not in the feed', async () => {
    viewConfig = { ...CALENDAR_VIEW, calendar: { ...CALENDAR_VIEW.calendar, titleField: 'secret_title' } };
    try {
      const { raw } = await link(ALICE);
      const body = (await feed(raw))!.body;
      expect(body).not.toContain('S-ALICE-1');
      expect(body).toContain('SUMMARY:');
    } finally {
      viewConfig = CALENDAR_VIEW;
    }
  });

  it('the view\'s filter follows the view', async () => {
    const { raw } = await link(ALICE);
    viewConfig = { ...CALENDAR_VIEW, filter: [{ field: 'status', operator: 'equals', value: 'closed' }] };
    try {
      expect((await feed(raw))!.body).not.toContain('SUMMARY:Standup');
    } finally {
      viewConfig = CALENDAR_VIEW;
    }
    expect((await feed(raw))!.body).toContain('SUMMARY:Standup');
  });

  describe('the line in front of the record link is in the language of the link\'s owner', () => {
    const LOCALE_SETTING = `${ORG}:localization.locale`;
    const setLocale = (userId: string, locale: string | null) => ql.update('sys_user', { id: userId, locale }, SYS as never);
    /** The words in front of the address, from the feed as a calendar app unfolds it. */
    const lineOf = async (raw: string) => {
      const body = (await feed(raw))!.body.replace(/\r\n /g, '');
      return /^DESCRIPTION:(.*) https:\/\/os\.example\/apps\/crm\/cfi_event\/record\/[^\r\n]+\r?$/m.exec(body)?.[1];
    };

    afterEach(async () => {
      await setLocale(ALICE, null);
      settings.delete(LOCALE_SETTING);
      appLocale = undefined;
    });

    it.each(Object.entries(CALENDAR_FEED_OPEN_LABELS))('%s', async (locale, words) => {
      const { raw } = await link(ALICE);
      await setLocale(ALICE, locale);
      expect(await lineOf(raw)).toBe(words);
    });

    it('two owners of links to one view each read their own', async () => {
      await setLocale(ALICE, 'zh-CN');
      const alices = await link(ALICE);
      const bobs = await link(BOB);
      expect(await lineOf(alices.raw)).toBe(CALENDAR_FEED_OPEN_LABELS['zh-Hans']);
      expect(await lineOf(bobs.raw)).toBe(CALENDAR_FEED_OPEN_LABELS.en);
    });

    it('an owner with no language of their own reads the organization\'s, then the app\'s default, then English', async () => {
      const { raw } = await link(ALICE);
      expect(await lineOf(raw)).toBe(CALENDAR_FEED_OPEN_LABELS.en);
      appLocale = 'ja-JP';
      expect(await lineOf(raw)).toBe(CALENDAR_FEED_OPEN_LABELS.ja);
      settings.set(LOCALE_SETTING, 'fr');
      expect(await lineOf(raw)).toBe(CALENDAR_FEED_OPEN_LABELS.fr);
      await setLocale(ALICE, 'de');
      expect(await lineOf(raw)).toBe(CALENDAR_FEED_OPEN_LABELS.de);
    });

    it('a language setting that cannot be read leaves the calendar served, in English', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const { raw } = await link(ALICE);
        settings.set(LOCALE_SETTING, new Error('settings store down'));
        expect(await lineOf(raw)).toBe(CALENDAR_FEED_OPEN_LABELS.en);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('settings store down'));
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('[#44153] the calendar is named as the console names its view, in the language of the link\'s owner', () => {
    const LOCALE_SETTING = `${ORG}:localization.locale`;
    const HOUR = 60 * 60 * 1000;
    const setLocale = (userId: string, locale: string | null) => ql.update('sys_user', { id: userId, locale }, SYS as never);
    /** The catalog's entry for a view's label, where the console looks it up. */
    const labelled = (view: string, label: string) => ({ objects: { [EVENT]: { _views: { [view]: { label } } } } });
    /** The calendar's name, from the feed as a calendar app unfolds it. */
    const nameOf = async (raw: string) => {
      const answer = (await feed(raw))!;
      const [, name] = /^X-WR-CALNAME:([^\r\n]*)/m.exec(answer.body.replace(/\r\n /g, ''))!;
      expect(answer.label).toBe(name);
      return name;
    };
    /** The name the list of subscriptions shows: the stored one. */
    const listed = async (id: string) =>
      (await ql.findOne(CALENDAR_FEED_OBJECT, { where: { id }, ...SYS } as never) as { label: string }).label;
    /** Make a link through the door; its answer, and the raw token. */
    const create = async (view = 'calendar') => {
      const { status, body } = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view } });
      expect(status).toBe(201);
      return { id: String(body.data.id), label: body.data.label as string, raw: String(body.data.url).split('/').at(-2)! };
    };
    const reset = (id: string) => call('POST', CALENDAR_FEED_RESET_ROUTE, { params: { id } });
    /** Created, read and listed: one name. */
    const expectNamed = async (name: string, view?: string) => {
      const made = await create(view);
      expect([made.label, await listed(made.id), await nameOf(made.raw), await listed(made.id)]).toEqual([name, name, name, name]);
      return made;
    };

    beforeEach(async () => {
      await ql.delete(CALENDAR_FEED_OBJECT, { where: { user_id: ALICE }, multi: true, ...SYS } as never);
      sessionUser = { id: ALICE, org: ORG };
      viewConfig = { ...CALENDAR_VIEW, label: 'Team schedule' };
      translations = { 'zh-CN': labelled('calendar', '团队日程'), 'fr-FR': labelled('calendar', 'Planning') };
    });
    afterEach(async () => {
      await setLocale(ALICE, null);
      settings.delete(LOCALE_SETTING);
      sessionUser = undefined;
      viewConfig = CALENDAR_VIEW;
      translations = {};
      servedRead = undefined;
      clock = NOW;
    });

    it('a view translated into the owner\'s language', async () => {
      await setLocale(ALICE, 'zh-CN');
      await expectNamed('团队日程');
    });

    it('a view with no translation in the owner\'s language is named as written', async () => {
      await setLocale(ALICE, 'ja-JP');
      await expectNamed('Team schedule');
    });

    it('an owner with no language of their own reads the organization\'s; with none named at all, the name is as written', async () => {
      const { raw } = await expectNamed('Team schedule');
      settings.set(LOCALE_SETTING, 'fr-FR');
      expect(await nameOf(raw)).toBe('Planning');
      await setLocale(ALICE, 'zh-CN');
      expect(await nameOf(raw)).toBe('团队日程');
    });

    it('an owner who changes language: the feed follows at once, the list with the next hourly write, and no read writes more than once', async () => {
      await setLocale(ALICE, 'zh-CN');
      const { id, raw } = await expectNamed('团队日程');
      await setLocale(ALICE, 'fr-FR');
      const update = vi.spyOn(ql, 'update');
      const writes = () => update.mock.calls.filter(([object]) => object === CALENDAR_FEED_OBJECT).map(([, data]) => {
        const { last_used_at, label } = data as Record<string, unknown>;
        return { last_used_at, label };
      });
      try {
        expect(await nameOf(raw)).toBe('Planning');
        expect([writes(), await listed(id)]).toEqual([[], '团队日程']);
        clock = new Date(NOW.getTime() + HOUR);
        expect(await nameOf(raw)).toBe('Planning');
        expect(await listed(id)).toBe('Planning');
        // The next hour's write names nothing: the stored name is the feed's.
        clock = new Date(NOW.getTime() + 2 * HOUR);
        await feed(raw);
        expect(writes()).toEqual([
          { last_used_at: new Date(NOW.getTime() + HOUR).toISOString(), label: 'Planning' },
          { last_used_at: clock.toISOString(), label: undefined },
        ]);
      } finally {
        update.mockRestore();
      }
    });

    it('a reset answers and stores the name as it is now; one whose view cannot be read still resets, under the stored name', async () => {
      const { id } = await expectNamed('Team schedule');
      await setLocale(ALICE, 'zh-CN');
      expect((await reset(id)).body.data.label).toBe('团队日程');
      expect(await listed(id)).toBe('团队日程');
      await setLocale(ALICE, 'fr-FR');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      servedRead = { getMetaItem: async () => { throw new Error('metadata store down'); } };
      try {
        const answer = await reset(id);
        expect([answer.status, answer.body.data.label]).toEqual([200, '团队日程']);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('metadata store down'));
        servedRead = undefined;
        expect(await nameOf(String(answer.body.data.url).split('/').at(-2)!)).toBe('Planning');
      } finally {
        warn.mockRestore();
      }
    });

    it('a personal view keeps its owner\'s words, in every language', async () => {
      const { id: view } = await ql.insert('sys_personal_view', {
        user_id: ALICE, object_name: EVENT, label: 'My week', config: { ...CALENDAR_VIEW, label: 'Team schedule' },
      }, { context: { isSystem: true, attributedUserId: ALICE, tenantId: ORG } } as never) as { id: string };
      translations = { 'zh-CN': labelled(view, '团队日程') };
      await setLocale(ALICE, 'zh-CN');
      const { raw } = await expectNamed('My week', view);
      // Renamed, the next read has the new name.
      await ql.update('sys_personal_view', { id: view, label: 'My month' }, SYS as never);
      expect(await nameOf(raw)).toBe('My month');
    });

    it('a label written as a locale map is read in the owner\'s language, and in English when none is named', async () => {
      translations = {};
      viewConfig = { ...CALENDAR_VIEW, label: { 'zh-CN': '团队日程', en: 'Team schedule' } };
      const { raw } = await expectNamed('Team schedule');
      await setLocale(ALICE, 'zh-CN');
      expect(await nameOf(raw)).toBe('团队日程');
    });

    it('a view the object itself lists is translated too', async () => {
      servedRead = {
        getMetaItem: async ({ type }) => ({
          item: type === 'object' ? { name: EVENT, listViews: { calendar: { ...CALENDAR_VIEW, label: 'Team schedule' } } } : undefined,
        }),
      };
      const { raw } = await expectNamed('Team schedule');
      await setLocale(ALICE, 'zh-CN');
      expect(await nameOf(raw)).toBe('团队日程');
    });

    it('a view renamed since its package shipped it has its new name, not the translation of the old one', async () => {
      let label = 'Team schedule';
      servedRead = {
        getMetaItem: async () => ({ item: { name: `${EVENT}.calendar`, object: EVENT, label, config: { ...CALENDAR_VIEW, label } } }),
        getPackagedViewBase: () => ({ name: `${EVENT}.calendar`, label: 'Team schedule' }),
      } as CalendarFeedServedRead;
      await setLocale(ALICE, 'zh-CN');
      const { raw } = await expectNamed('团队日程');
      label = 'On call';
      expect(await nameOf(raw)).toBe('On call');
    });

    it('translations that cannot be read leave the calendar served, under the name as written', async () => {
      await setLocale(ALICE, 'zh-CN');
      const { raw } = await expectNamed('团队日程');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      translations = new Error('translation store down');
      try {
        expect(await nameOf(raw)).toBe('Team schedule');
        expect((await feed(raw))!.body).toContain('SUMMARY:Standup');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('translation store down'));
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('[#48388] an event titled by a choice has its option\'s label, in the language of the link\'s owner', () => {
    const LOCALE_SETTING = `${ORG}:localization.locale`;
    const setLocale = (userId: string, locale: string | null) => ql.update('sys_user', { id: userId, locale }, SYS as never);
    const ids: string[] = [];
    /** The titles of the three events below, earliest first, as a calendar app reads them through the door. */
    const titlesOf = async (raw: string) => {
      const answer = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
      expect(answer.status).toBe(200);
      return [...answer.sent!.replace(/\r\n /g, '').matchAll(/^SUMMARY:([^\r\n]*)/gm)].map((m) => m[1]).slice(-3);
    };

    beforeAll(async () => {
      const asAlice = { context: { isSystem: true, tenantId: ORG, attributedUserId: ALICE } } as never;
      for (const [day, stage] of [['20', 'in_progress'], ['21', 'done'], ['22', 'done']]) {
        const row = await ql.insert(EVENT, {
          name: `Event ${day}`, stage, starts_at: `2026-12-${day}T01:00:00.000Z`, status: 'open', owner_id: ALICE,
        }, asAlice) as { id: string };
        ids.push(String(row.id));
      }
      // Stored before its option was removed: written past the engine, which refuses it now.
      await (kernel.getService<SqlDriver>('driver.default') as any).knex(EVENT).where({ id: ids[2] }).update({ stage: 'retired' });
    });
    beforeEach(() => {
      viewConfig = { ...CALENDAR_VIEW, calendar: { ...CALENDAR_VIEW.calendar, titleField: 'stage' } };
      translations = {
        'zh-CN': { objects: { [EVENT]: { fields: { stage: { options: { in_progress: '进行中', done: '已完成' } } } } } },
        'fr-FR': { objects: { [EVENT]: { fields: { stage: { options: { in_progress: 'En cours' } } } } } },
      };
    });
    afterEach(async () => {
      await setLocale(ALICE, null);
      settings.delete(LOCALE_SETTING);
      viewConfig = CALENDAR_VIEW;
      translations = {};
      metadataObjectArm = objectArm;
      servedRead = undefined;
    });
    afterAll(async () => {
      for (const id of ids) await ql.delete(EVENT, { where: { id }, ...SYS } as never);
    });

    it('with no language named, the label as declared; a value that is none of the options as stored', async () => {
      const { raw } = await link(ALICE);
      expect(await titlesOf(raw)).toEqual(['In progress', 'Done', 'retired']);
    });

    it('the organization\'s language, then the owner\'s own; an option with no translation as declared', async () => {
      const { raw } = await link(ALICE);
      settings.set(LOCALE_SETTING, 'fr-FR');
      expect(await titlesOf(raw)).toEqual(['En cours', 'Done', 'retired']);
      await setLocale(ALICE, 'zh-CN');
      expect(await titlesOf(raw)).toEqual(['进行中', '已完成', 'retired']);
    });

    it('a record whose own name field is a choice, where the view names no title field', async () => {
      viewConfig = { ...CALENDAR_VIEW, calendar: { startDateField: 'starts_at' } };
      metadataObjectArm = { getObject: async (name) => ({ ...(ql.getSchema(name) as object), nameField: 'stage' }) };
      await setLocale(ALICE, 'zh-CN');
      const { raw } = await link(ALICE);
      expect(await titlesOf(raw)).toEqual(['进行中', '已完成', 'retired']);
    });

    it('a kernel whose metadata service does not hold the object reads the options from the engine', async () => {
      metadataObjectArm = { getObject: async () => undefined };
      const { raw } = await link(ALICE);
      expect(await titlesOf(raw)).toEqual(['In progress', 'Done', 'retired']);
    });

    it('an option the customer renamed has their words, not the translation of the package\'s', async () => {
      await setLocale(ALICE, 'zh-CN');
      const packaged = ql.getSchema(EVENT) as unknown as { fields: Record<string, { options?: Array<{ value: string; label: string }> }> };
      const shipped = structuredClone(packaged.fields.stage);
      shipped.options![1]!.label = 'Finished';
      servedRead = {
        getMetaItem: async () => ({ item: { config: viewConfig } }),
        getPackagedObjectBase: () => ({ ...packaged, fields: { ...packaged.fields, stage: shipped } }),
      } as CalendarFeedServedRead;
      const { raw } = await link(ALICE);
      expect(await titlesOf(raw)).toEqual(['进行中', 'Done', 'retired']);
    });

    it('translations that cannot be read leave the calendar served, its titles as declared', async () => {
      await setLocale(ALICE, 'zh-CN');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { raw } = await link(ALICE);
      const declared = ['In progress', 'Done', 'retired'];
      try {
        translations = new Error('translation store down');
        expect(await titlesOf(raw)).toEqual(declared);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('translation store down'));
      } finally {
        warn.mockRestore();
      }
    });
  });

  it('a made-up or malformed token does not serve', async () => {
    expect(await feed(generateCalendarFeedToken().raw)).toBeUndefined();
    expect(await feed('osk_not-a-feed-token')).toBeUndefined();
  });

  it('a deleted link does not serve', async () => {
    const { raw, id } = await link(ALICE);
    expect(await feed(raw)).toBeDefined();
    await ql.delete(CALENDAR_FEED_OBJECT, { where: { id }, ...SYS } as never);
    expect(await feed(raw)).toBeUndefined();
  });

  it('the organization\'s switch turned off stops every link at once, and on again restores them', async () => {
    const { raw } = await link(ALICE);
    settings.set(`${ORG}:${CALENDAR_FEED_SETTINGS_NAMESPACE}.${CALENDAR_FEED_SETTINGS_ENABLED_KEY}`, false);
    try {
      expect(await feed(raw)).toBeUndefined();
    } finally {
      settings.delete(`${ORG}:${CALENDAR_FEED_SETTINGS_NAMESPACE}.${CALENDAR_FEED_SETTINGS_ENABLED_KEY}`);
    }
    expect(await feed(raw)).toBeDefined();
  });

  it('a banned owner\'s link does not serve (a directory deactivation bans)', async () => {
    const { raw } = await link(BOB);
    await ql.update('sys_user', { id: BOB, banned: true }, SYS as never);
    try {
      expect(await feed(raw)).toBeUndefined();
    } finally {
      await ql.update('sys_user', { id: BOB, banned: false }, SYS as never);
    }
    expect(await feed(raw)).toBeDefined();
  });

  it('an owner who left the organization: the link does not serve', async () => {
    const carol = 'usr_cfi_carol';
    await ql.insert('sys_user', { id: carol, email: `${carol}@cfi.example`, name: carol, email_verified: true }, SYS as never);
    const member = await ql.insert('sys_member', { organization_id: ORG, user_id: carol, role: 'member' }, SYS as never) as { id: string };
    const { raw } = await link(carol);
    expect(await feed(raw)).toBeDefined();
    await ql.delete('sys_member', { where: { id: member.id }, ...SYS } as never);
    expect(await feed(raw)).toBeUndefined();
  });

  describe('the link meets the authentication policy its owner\'s API key meets', () => {
    afterEach(() => { authGates = undefined; });

    /** The real posture computation, over the same engine. */
    const policy = (config: Record<string, unknown>) => {
      const manager = new AuthManager({
        secret: 'test-secret-at-least-32-chars-long-feed',
        baseUrl: 'http://localhost:3000',
        dataEngine: ql as never,
        ...config,
      } as never);
      authGates = (userId, options) => manager.resolveUserAuthGates(userId, options);
    };
    const longAgo = '2020-01-01T00:00:00.000Z';

    it('an account-scope hold answers the one 404 and deletes nothing; the link serves again when the owner meets the policy', async () => {
      const { raw, id } = await link(BOB);
      policy({ mfaRequirement: 'everyone', mfaGracePeriodDays: 7, plugins: { twoFactor: true } });
      await ql.update('sys_user', { id: BOB, mfa_required_at: longAgo, two_factor_enabled: false }, SYS as never);
      try {
        const held = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
        const unknown = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: generateCalendarFeedToken().raw } });
        expect(held.status).toBe(404);
        expect(held.body?.error?.code).toBe('RESOURCE_NOT_FOUND');
        expect(held.body, 'the answer never says why').toEqual(unknown.body);
        expect(held.headers).toEqual(unknown.headers);
        const row = await ql.findOne(CALENDAR_FEED_OBJECT, { where: { id }, ...SYS } as never) as Record<string, any>;
        expect(row?.id).toBe(id);
        expect(row.last_used_at ?? null, 'a refused read is no use of the link').toBeNull();

        await ql.update('sys_user', { id: BOB, two_factor_enabled: true }, SYS as never);
        expect((await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } })).status).toBe(200);
      } finally {
        await ql.update('sys_user', { id: BOB, mfa_required_at: null, two_factor_enabled: false }, SYS as never);
      }
    });

    it('CONTROL: a credential-scope posture (an expired password) holds password sign-in alone, and the link serves', async () => {
      const { raw } = await link(BOB);
      policy({ passwordExpiryDays: 30 });
      await ql.update('sys_user', { id: BOB, password_changed_at: longAgo }, SYS as never);
      try {
        expect((await authGates!(BOB)).map((gate) => (gate as { code: string }).code)).toEqual(['PASSWORD_EXPIRED']);
        expect(await feed(raw)).toBeDefined();
      } finally {
        await ql.update('sys_user', { id: BOB, password_changed_at: null }, SYS as never);
      }
    });

    it('the policy asked is the one of the link\'s own organization', async () => {
      const here = await link(ALICE);
      const there = await link(ALICE, OTHER_ORG);
      authGates = async (_userId, options) => (options?.organizationId === OTHER_ORG
        ? [{ code: 'MFA_REQUIRED', message: 'Set up an authenticator app.' }]
        : []);
      expect(await feed(here.raw)).toBeDefined();
      expect(await feed(there.raw)).toBeUndefined();
    });

    it('a posture that cannot be computed is no admission: 503, never the calendar', async () => {
      const { raw } = await link(ALICE);
      authGates = async () => { throw new Error('posture unavailable (test)'); };
      const answer = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
      expect(answer.status).toBe(503);
      expect(answer.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
      expect(answer.sent).toBeUndefined();
    });
  });

  it('a link made in an organization its owner does not belong to does not serve', async () => {
    // Bob was never a member of the other organization: a link stamped there
    // (by a hand-written row) reads nothing, as a key outside its member's
    // organization does.
    const { raw } = await link(BOB, OTHER_ORG);
    expect(await feed(raw)).toBeUndefined();
    // Alice is a member of both: her link there serves.
    expect(await feed((await link(ALICE, OTHER_ORG)).raw)).toBeDefined();
  });

  it('a view that is no longer a calendar view does not serve', async () => {
    const { raw } = await link(ALICE);
    viewConfig = { ...CALENDAR_VIEW, type: 'grid' };
    try {
      expect(await feed(raw)).toBeUndefined();
    } finally {
      viewConfig = CALENDAR_VIEW;
    }
  });

  describe('[#43337] a package view is the one the `protocol` service serves, never the metadata service\'s copy', () => {
    const [ONE, TWO] = ['com.cfi.one', 'com.cfi.two'];
    /** A calendar view item under `name`, filed under `pkg` as an install files it. */
    const ship = (pkg: string, name: string, body: Record<string, unknown> = {}, item: Record<string, unknown> = {}) =>
      ql.registry.registerItem('view', {
        name: `${EVENT}.${name}`, object: EVENT, viewKind: 'list', label: name, config: { ...CALENDAR_VIEW, label: name, ...body }, ...item,
      } as never, 'name' as never, pkg);
    const create = async (view: string, owner = ALICE) => {
      sessionUser = { id: owner, org: ORG };
      try {
        return await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view } });
      } finally {
        sessionUser = undefined;
      }
    };
    /** No link serves: the feed's one `404`, and the create door's `400`, storing nothing. */
    const expectRefused = async (view: string, raw: string) => {
      const answer = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
      expect([view, answer.status, answer.body?.error?.code]).toEqual([view, 404, 'RESOURCE_NOT_FOUND']);
      expect(answer.sent).toBeUndefined();
      const refused = await create(view);
      expect([view, refused.status, refused.body?.error?.code]).toEqual([view, 400, 'VALIDATION_ERROR']);
    };

    beforeAll(async () => {
      await ql.insert('sys_user_permission_set', { user_id: ALICE, permission_set: AUDIENCE_SET.name }, SYS as never);
      for (const id of [ONE, TWO]) ql.registry.installPackage({ id, name: id, version: '1.0.0' } as never, 'code');
      ship(ONE, 'shipped');
      // The metadata service holds a calendar of this name too (see `deps`).
      ship(ONE, 'calendar', { filter: [{ field: 'status', operator: 'equals', value: 'closed' }] });
      // Two packages ship the name, the second for another audience.
      ship(ONE, 'twin');
      ship(TWO, 'twin', { requiredPermissions: ['cfi.managers'] });
      ship(ONE, 'held_body', { requiredPermissions: ['cfi.calendar'] });
      ship(ONE, 'held_item', {}, { requiredPermissions: ['cfi.calendar'] });
      ship(ONE, 'other_body', { requiredPermissions: ['cfi.calendar', 'cfi.managers'] });
      ship(ONE, 'other_item', {}, { requiredPermissions: ['cfi.managers'] });
    });
    beforeEach(() => { servedRead = kernel.getService<CalendarFeedServedRead>('protocol'); });
    afterEach(() => { servedRead = undefined; });

    it('a view the metadata service does not hold serves; disabled, the feed is 404 and create 400; enabled, it serves again', async () => {
      const { raw } = await link(ALICE, ORG, { view_name: 'shipped' });
      expect((await feed(raw))?.body).toContain('SUMMARY:Standup');
      ql.registry.disablePackage(ONE);
      try {
        await expectRefused('shipped', raw);
        // …though the metadata service still answers a calendar of the name.
        await expectRefused('calendar', (await link(ALICE)).raw);
      } finally {
        ql.registry.enablePackage(ONE);
      }
      expect((await feed(raw))?.body).toContain('SUMMARY:Standup');
      expect((await create('shipped', BOB)).status).toBe(201);
    });

    it('the served body is the one read: its filter, not the metadata service\'s copy', async () => {
      const { raw } = await link(ALICE);
      expect((await feed(raw))?.body).not.toContain('SUMMARY:Standup');
      servedRead = undefined;
      expect((await feed(raw))?.body).toContain('SUMMARY:Standup');
    });

    it('[#44153] the served view\'s name is its translation in the owner\'s language', async () => {
      const { raw } = await link(BOB, ORG, { view_name: 'shipped' });
      expect((await feed(raw))?.label).toBe('shipped');
      translations = { 'zh-CN': { objects: { [EVENT]: { _views: { shipped: { label: '已发货' } } } } } };
      await ql.update('sys_user', { id: BOB, locale: 'zh-CN' }, SYS as never);
      try {
        expect((await feed(raw))?.label).toBe('已发货');
      } finally {
        translations = {};
        await ql.update('sys_user', { id: BOB, locale: null }, SYS as never);
      }
    });

    it('a name two packages ship: the feed is the holder the plain read serves, judged for that holder\'s audience', async () => {
      const { raw } = await link(ALICE, ORG, { view_name: 'twin' });
      const holder = async () => ((await servedRead!.getMetaItem({ type: 'view', name: `${EVENT}.twin` }))?.item as { _packageId?: string })._packageId;
      expect(await holder()).toBe(ONE);
      expect((await feed(raw))?.body).toContain('SUMMARY:Standup');
      ql.registry.disablePackage(ONE);
      try {
        expect(await holder()).toBe(TWO);
        await expectRefused('twin', raw);
      } finally {
        ql.registry.enablePackage(ONE);
      }
    });

    it.each(['other_body', 'other_item'])('an owner who does not hold the view\'s audience is not served it: %s', async (view) => {
      await expectRefused(view, (await link(ALICE, ORG, { view_name: view })).raw);
    });

    it.each(['held_body', 'held_item'])('CONTROL: an owner who holds it is: %s', async (view) => {
      expect((await feed((await link(ALICE, ORG, { view_name: view })).raw))?.body).toContain('SUMMARY:Standup');
    });

    it('a served read that refuses an ambiguous name answers no calendar, the metadata service\'s and the object\'s own list view included', async () => {
      const real = servedRead!;
      const { raw } = await link(ALICE);
      const asked: string[] = [];
      servedRead = {
        getMetaItem: async (ref) => {
          asked.push(ref.type);
          if (ref.type === 'view') throw Object.assign(new Error('no view'), { status: 409, code: 'RESOURCE_CONFLICT' });
          return { item: { name: EVENT, listViews: { calendar: CALENDAR_VIEW } } };
        },
      };
      await expectRefused('calendar', raw);
      expect(new Set(asked)).toEqual(new Set(['view']));
      servedRead = real;
      expect(await feed(raw)).toBeDefined();
    });

    // [#43362] An outage is not a link that is gone: a calendar app drops a
    // subscription that answers 404 and tries one that answers a fault again.
    it.each<[string, string, unknown, string[]]>([
      ['the view, by a store that says so', 'view', Object.assign(new Error('metadata store down'), { status: 503, code: 'SERVICE_UNAVAILABLE' }), ['view']],
      ['the view, by a bare error', 'view', new Error('metadata store down'), ['view']],
      ['the object whose own list view it is', 'object', new Error('metadata store down'), ['view', 'object']],
    ])('a served read that fails answers the feed\'s fault, never the 404 and never another copy of the view: %s', async (_what, failing, error, read) => {
      const { raw } = await link(ALICE);
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const asked: string[] = [];
      servedRead = {
        getMetaItem: async (ref) => {
          asked.push(ref.type);
          if (ref.type === failing) throw error;
          return { item: ref.type === 'object' ? { name: EVENT, listViews: { calendar: CALENDAR_VIEW } } : undefined };
        },
      };
      try {
        const answer = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
        expect([answer.status, answer.body?.error?.code]).toEqual([500, 'INTERNAL_ERROR']);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.sent).toBeUndefined();
        expect(JSON.stringify(answer.body)).not.toContain('metadata store down');
        expect(asked).toEqual(read);
        // The create door says it could not be read, not that the view is no calendar.
        expect((await create('calendar')).status).toBeGreaterThanOrEqual(500);
      } finally {
        servedRead = kernel.getService<CalendarFeedServedRead>('protocol');
        logged.mockRestore();
      }
      expect((await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } })).status).toBe(200);
    });
  });

  it('the feed door: 200 text/calendar for a link that serves, the same 404 for every one that does not', async () => {
    const { raw } = await link(ALICE);
    const ok = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.sent).toContain('BEGIN:VCALENDAR');
    expect(ok.sentBytes, 'sent as bytes, so the adapter keeps text/calendar').toBe(true);

    const missing = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: generateCalendarFeedToken().raw } });
    const malformed = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: 'nope' } });
    for (const answer of [missing, malformed]) {
      expect(answer.status).toBe(404);
      expect(answer.body?.error?.code).toBe('RESOURCE_NOT_FOUND');
    }
    expect(missing.body).toEqual(malformed.body);

    const query = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw }, query: { user: BOB } });
    expect(query.status).toBe(400);
  });

  describe('the object\'s metadata at the records step', () => {
    const get: CalendarFeedMetadata['get'] = async (type) => {
      if (type === 'view') return { config: viewConfig };
      throw new Error('metadata store down');
    };
    const down = async () => { throw new Error('metadata store down'); };
    const failures: Array<[string, Partial<CalendarFeedMetadata>]> = [
      ['getObject rejects', { getObject: down }],
      ['get rejects, on a service with no getObject', { get }],
      // The registered service's own shape: `get` and `getObject` answer
      // `undefined` for an unreachable store, and only the verdict says so.
      ['getObject answers undefined and getDiagnosed says degraded', {
        getObject: async () => undefined,
        getDiagnosed: async () => ({ data: undefined, degraded: true, errors: ['database: metadata store down'] }),
      }],
      ['the read is refused with a 4xx of its own', {
        getObject: async () => { throw Object.assign(new Error('refused'), { status: 409, code: 'RESOURCE_CONFLICT' }); },
      }],
    ];

    it.each(failures)('a failed read answers the door\'s fault, never a reduced feed or the 404: %s', async (_name, arm) => {
      const { raw } = await link(ALICE);
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      metadataObjectArm = arm;
      try {
        const answer = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
        expect(answer.status).toBe(500);
        expect(answer.body?.error?.code).toBe('INTERNAL_ERROR');
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.sent).toBeUndefined();
        expect(JSON.stringify(answer.body)).not.toContain('metadata store down');
      } finally {
        metadataObjectArm = objectArm;
        logged.mockRestore();
      }
      expect((await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } })).status).toBe(200);
    });

    it.each<[string, Partial<CalendarFeedMetadata>]>([
      ['getObject answers undefined', { getObject: async () => undefined }],
      ['getDiagnosed says a clean miss', { getDiagnosed: async () => ({ data: undefined, degraded: false, errors: [] }) }],
    ])('an object the service does not hold is no failure, and the feed is served: %s', async (_name, arm) => {
      const { raw } = await link(ALICE);
      metadataObjectArm = arm;
      try {
        const answer = await call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token: raw } });
        expect(answer.status).toBe(200);
        expect(answer.sent).toContain('SUMMARY:Standup');
      } finally {
        metadataObjectArm = objectArm;
      }
    });
  });

  describe('the per-token budget', () => {
    const { max, window } = CALENDAR_FEED_RATE_LIMIT;
    const read = (token: string) => call('GET', CALENDAR_FEED_READ_ROUTE, { params: { token } });
    const spend = async (token: string, status: number) => {
      for (let i = 1; i <= max; i++) expect((await read(token)).status, `read ${i}`).toBe(status);
    };
    const expectOver = (answer: Awaited<ReturnType<typeof read>>) => {
      expect(answer.status).toBe(429);
      expect(answer.body?.error?.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.sent).toBeUndefined();
    };

    it('past the limit: 429 with Retry-After, before the owner or a record is read; the next window serves again', async () => {
      const { raw } = await link(ALICE);
      await spend(raw, 200);
      const find = vi.spyOn(ql, 'find');
      try {
        clock = new Date(NOW.getTime() + 20_000);
        const over = await read(raw);
        expectOver(over);
        expect(over.headers['retry-after']).toBe(String(window - 20));
        expect(over.body.error).toMatchObject({ httpStatus: 429, details: { retryAfterSeconds: window - 20 } });
        expect(find.mock.calls.map(([object]) => object)).toEqual([CALENDAR_FEED_OBJECT]);
        // Refused reads do not push the window out.
        clock = new Date(NOW.getTime() + window * 1000);
        expect((await read(raw)).status).toBe(200);
      } finally {
        find.mockRestore();
        clock = NOW;
      }
    });

    it('two links of one owner are counted apart', async () => {
      const [one, two] = [await link(ALICE), await link(ALICE)];
      await spend(one.raw, 200);
      expectOver(await read(one.raw));
      expect((await read(two.raw)).status).toBe(200);
    });

    it('a token no link carries is never counted, and always answers the 404', async () => {
      const take = vi.fn(suiteLimiter.take);
      limiter = { take };
      try {
        const unknown = generateCalendarFeedToken().raw;
        const first = await read(unknown);
        for (let i = 0; i <= max; i++) expect(await read(unknown)).toEqual(first);
        expect(first.status).toBe(404);
        await read('nope');
        expect(take).not.toHaveBeenCalled();
      } finally {
        limiter = suiteLimiter;
      }
    });

    it('a link that does not serve spends its budget like one that does', async () => {
      const { raw } = await link(BOB, OTHER_ORG);
      await spend(raw, 404);
      expectOver(await read(raw));
    });

    it('counts under the stored hash, never the token', async () => {
      const keys: string[] = [];
      const store = new InProcessCounterStore();
      const recording: CounterStore = {
        get: (key) => store.get(key),
        set: (key, value, ttl) => { keys.push(key); return store.set(key, value, ttl); },
      };
      limiter = createCalendarFeedRateLimiter({ counterStore: async () => recording });
      try {
        const { raw } = await link(ALICE);
        await read(raw);
        expect(keys).toEqual([`calendar-feed:${hashCalendarFeedToken(raw)}`]);
      } finally {
        limiter = suiteLimiter;
      }
    });

    it('while the counter store fails the feed is served and the limit holds, counted in this process', async () => {
      const warn = vi.fn();
      const down = async () => { throw new Error('cache down'); };
      limiter = createCalendarFeedRateLimiter({ counterStore: async () => ({ get: down, set: down }), logger: { warn } });
      try {
        const { raw } = await link(ALICE);
        await spend(raw, 200);
        expectOver(await read(raw));
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        limiter = suiteLimiter;
      }
    });
  });

  it('create answers the raw link once and stores only its hash; a second link for the view is a conflict', async () => {
    await ql.delete(CALENDAR_FEED_OBJECT, { where: { user_id: BOB }, multi: true, ...SYS } as never);
    sessionUser = { id: BOB, org: ORG };
    try {
      const created = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' } });
      expect(created.status).toBe(201);
      const url: string = created.body?.data?.url;
      expect(url).toMatch(/^https:\/\/os\.example\/api\/v1\/calendar-feeds\/osc_[A-Za-z0-9_-]{43}\/calendar\.ics$/);
      const raw = url.split('/').at(-2)!;
      const stored = await ql.findOne(CALENDAR_FEED_OBJECT, { where: { id: created.body.data.id }, ...SYS } as never) as Record<string, any>;
      expect(stored.user_id).toBe(BOB);
      expect(JSON.stringify(stored)).not.toContain(raw);
      expect(await feed(raw)).toBeDefined();

      const again = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' } });
      expect(again.status).toBe(409);

      // Reset: the old link dies at once, the new one serves.
      const reset = await call('POST', CALENDAR_FEED_RESET_ROUTE, { params: { id: created.body.data.id } });
      expect(reset.status).toBe(200);
      const fresh = String(reset.body?.data?.url).split('/').at(-2)!;
      expect(await feed(raw)).toBeUndefined();
      expect(await feed(fresh)).toBeDefined();
    } finally {
      sessionUser = undefined;
    }
  });

  it('creates sent together make one link: the others are told of it (#42847)', async () => {
    await ql.delete(CALENDAR_FEED_OBJECT, { where: { user_id: BOB }, multi: true, ...SYS } as never);
    sessionUser = { id: BOB, org: ORG };
    try {
      const answers = await Promise.all(Array.from({ length: 6 }, () =>
        call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' } })));
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
      const rows = await ql.find(CALENDAR_FEED_OBJECT, { where: { user_id: BOB }, ...SYS } as never) as Array<{ id: string }>;
      expect(rows).toHaveLength(1);
      for (const told of answers.filter((a) => a.status === 409)) expect(told.body.error.details.id).toBe(rows[0].id);
    } finally {
      sessionUser = undefined;
    }
  });

  it('with no public origin the link is the path alone: the request\'s Host and X-Forwarded-Host never name its origin', async () => {
    await ql.delete(CALENDAR_FEED_OBJECT, { where: { user_id: BOB }, multi: true, ...SYS } as never);
    sessionUser = { id: BOB, org: ORG };
    publicOrigin = undefined;
    const spoofed = { host: 'attacker.example', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https' };
    try {
      const created = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' }, headers: spoofed });
      expect(created.status).toBe(201);
      expect(created.body?.data?.url).toMatch(/^\/api\/v1\/calendar-feeds\/osc_[A-Za-z0-9_-]{43}\/calendar\.ics$/);
      expect(created.body?.data?.url).toBe(created.body?.data?.path);

      const reset = await call('POST', CALENDAR_FEED_RESET_ROUTE, { params: { id: created.body.data.id }, headers: spoofed });
      expect(reset.status).toBe(200);
      expect(reset.body?.data?.url).toBe(reset.body?.data?.path);
      expect(JSON.stringify([created.body, reset.body])).not.toContain('attacker.example');
    } finally {
      sessionUser = undefined;
      publicOrigin = 'https://os.example';
    }
  });

  it('create refuses a body naming an owner, a view that is not a calendar view, and a switched-off organization', async () => {
    sessionUser = { id: ALICE, org: ORG };
    try {
      const planted = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar', user_id: BOB } });
      expect(planted.status).toBe(400);
      const notCalendar = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'nope' } });
      expect(notCalendar.status).toBe(400);
      settings.set(`${ORG}:${CALENDAR_FEED_SETTINGS_NAMESPACE}.${CALENDAR_FEED_SETTINGS_ENABLED_KEY}`, false);
      try {
        const off = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' } });
        expect(off.status).toBe(403);
      } finally {
        settings.delete(`${ORG}:${CALENDAR_FEED_SETTINGS_NAMESPACE}.${CALENDAR_FEED_SETTINGS_ENABLED_KEY}`);
      }
    } finally {
      sessionUser = undefined;
    }
    const anonymous = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' } });
    expect(anonymous.status).toBe(401);
  });

  it('reset of another member\'s link answers as an unknown id', async () => {
    const { id } = await link(BOB);
    sessionUser = { id: ALICE, org: ORG };
    try {
      const answer = await call('POST', CALENDAR_FEED_RESET_ROUTE, { params: { id } });
      expect(answer.status).toBe(404);
    } finally {
      sessionUser = undefined;
    }
  });

  it('a link made or reset on an impersonation session is written naming the administrator beside the member', async () => {
    await ql.delete(CALENDAR_FEED_OBJECT, { where: { user_id: BOB }, multi: true, ...SYS } as never);
    const insert = vi.spyOn(ql, 'insert');
    const update = vi.spyOn(ql, 'update');
    const writes = (spy: typeof insert | typeof update) =>
      spy.mock.calls.filter((call) => call[0] === CALENDAR_FEED_OBJECT).map((call) => (call[2] as { context?: Record<string, unknown> })?.context);
    sessionUser = { id: BOB, org: ORG, impersonatedBy: ALICE };
    try {
      const created = await call('POST', CALENDAR_FEED_CREATE_ROUTE, { body: { object: EVENT, view: 'calendar' } });
      expect(created.status).toBe(201);
      const reset = await call('POST', CALENDAR_FEED_RESET_ROUTE, { params: { id: created.body.data.id } });
      expect(reset.status).toBe(200);
      expect(writes(insert)).toEqual([expect.objectContaining({ attributedUserId: BOB, impersonatedBy: ALICE })]);
      expect(writes(update)).toEqual([expect.objectContaining({ attributedUserId: BOB, impersonatedBy: ALICE })]);
    } finally {
      sessionUser = undefined;
      insert.mockRestore();
      update.mockRestore();
    }
  });

  it('mounts the delete door', () => {
    expect(routes.has(`DELETE ${CALENDAR_FEED_DELETE_ROUTE}`)).toBe(true);
  });
});
