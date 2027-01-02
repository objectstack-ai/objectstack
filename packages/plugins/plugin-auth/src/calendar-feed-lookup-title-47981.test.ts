// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47981] The calendar feed of a view whose title field points at another
 * record, on the real engine and the real security plugin.
 *
 * Two rules, each with a test that fails without it:
 *  - the event is titled by the name of the record the field points at, which
 *    is that record's own display field, read as the link's owner;
 *  - a record the owner may not be shown (its object, its row or its name
 *    field refused, or the record gone) leaves neither its name nor its id
 *    anywhere in the document, and the event has its own record's name.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, resolveUserSecurityContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { authIdentityObjects } from './manifest.js';
import { renderCalendarFeed } from './calendar-feed-ics.js';
import { readCalendarFeedEvents, type CalendarFeedMetadata } from './calendar-feed-source.js';

const LEAVE = 'clt_leave';
const PERSON = 'clt_person';
const TICKET = 'clt_ticket';
const SLOT = 'clt_slot';
const CLOSED = 'clt_closed';
const GONE = 'clg_gone';
const GONE_PACKAGE = 'com.clg.gone';
const ORG = 'org_clt';
const NOW = new Date('2026-12-15T09:00:00.000Z');
const SYS = { context: { isSystem: true, tenantId: ORG } } as never;

const readAll = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };

/** What each owner may read of the people the events name. Each holds exactly this set. */
const OWNERS = {
  usr_clt_all: { objects: { [PERSON]: readAll } },
  /** No person of region HIDDEN. */
  usr_clt_rows: {
    objects: { [PERSON]: readAll },
    rowLevelSecurity: [{ name: 'clt_person_region', object: PERSON, operation: 'all', using: "record.region != 'HIDDEN'" }],
  },
  /** People, but not their name. */
  usr_clt_field: { objects: { [PERSON]: readAll }, fields: { [`${PERSON}.full_name`]: { readable: false, editable: false } } },
  /** No person at all. */
  usr_clt_object: { objects: {} },
  /** No person at all, and not their name either. */
  usr_clt_both: { objects: {}, fields: { [`${PERSON}.full_name`]: { readable: false, editable: false } } },
  /** People, but not the field of the leave that points at one. */
  usr_clt_title: { objects: { [PERSON]: readAll }, fields: { [`${LEAVE}.employee`]: { readable: false, editable: false } } },
} as const;
type Owner = keyof typeof OWNERS;

const SETS = Object.entries(OWNERS).map(([owner, grant]) => PermissionSetSchema.parse({
  name: `set_${owner}`,
  label: `Set of ${owner}`,
  ...grant,
  objects: {
    [LEAVE]: readAll, [TICKET]: readAll, ...(owner === 'usr_clt_object' ? {} : { [SLOT]: readAll }), [CLOSED]: readAll, [GONE]: readAll,
    ...grant.objects,
  },
}));

const text = { type: 'text' };
const to = (reference: string, rest: Record<string, unknown> = {}) => ({ type: 'lookup', reference, ...rest });
const named = (name: string, enable?: Record<string, unknown>) => ({
  name, label: name, sharingModel: 'public_read', ...(enable ? { enable } : {}), fields: { name: text },
});

const OBJECTS = [
  ...authIdentityObjects,
  {
    // Named by a field that is not called `name`.
    name: PERSON, label: 'Person', sharingModel: 'public_read', nameField: 'full_name',
    fields: { code: text, full_name: text, region: text },
  },
  // Named by a reference of its own, so its name is another record's id.
  { name: TICKET, label: 'Ticket', sharingModel: 'public_read', nameField: 'holder', fields: { holder: to(PERSON) } },
  // Declares its `id` and no text field beside it, so the registry names it by `id`.
  { name: SLOT, label: 'Slot', sharingModel: 'public_read', fields: { id: text, seats: { type: 'number' } } },
  named(CLOSED, { apiEnabled: false }),
  {
    name: LEAVE, label: 'Leave', sharingModel: 'public_read', nameField: 'reason',
    fields: {
      reason: text,
      starts_at: { type: 'datetime' },
      employee: to(PERSON),
      approver: to(PERSON, { type: 'master_detail' }),
      shown: to(PERSON, { referenceNameVisible: true }),
      cover: to(PERSON, { multiple: true }),
      member: { type: 'user' },
      parent: { type: 'tree', reference: LEAVE },
      ticket: to(TICKET),
      slot: to(SLOT, { referenceNameVisible: true }),
      closed: to(CLOSED),
      gone: to(GONE),
    },
  },
];

const plugin = (name: string, init: (ctx: PluginContext) => Promise<void>, dependencies: string[] = []): Plugin =>
  ({ name, type: 'standard', version: '1.0.0', dependencies, init });

describe('[#47981] the calendar feed of a view titled by a field that points at another record', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let driver: SqlDriver;
  /** The ids a feed must not show where the record is not the owner's to read. */
  const ids: Record<string, string> = {};

  /** The whole document `owner` is served for a view titled by `titleField`, and its titles. */
  async function feedOf(owner: Owner, titleField: string | undefined, metadata?: CalendarFeedMetadata) {
    const events = await readCalendarFeedEvents({
      view: { naming: { label: 'Away', fallback: 'away' }, objectName: LEAVE, startDateField: 'starts_at', titleField },
      engine: ql as never,
      metadata,
      ownerContext: await resolveUserSecurityContext(ql as never, owner, { tenantId: ORG }),
      now: NOW,
      recordUrl: (id) => `https://os.example/record/${id}`,
    });
    const body = renderCalendarFeed({
      name: 'Away', objectName: LEAVE, uidHost: 'os.example', openLabel: 'Open', generatedAt: NOW, events: events!,
    }).replace(/\r\n /g, '');
    return { body, titles: [...body.matchAll(/^SUMMARY:(.*?)\r?$/gm)].map((m) => m[1]!).sort() };
  }

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use(plugin('test.driver', async (ctx) => { ctx.registerService('driver.default', driver); }));
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(plugin('test.objects', async (ctx) => {
      const manifest = ctx.getService<{ register(m: unknown): unknown }>('manifest');
      const base = { version: '1.0.0', type: 'plugin' };
      manifest.register({ ...base, id: 'com.clt.app', namespace: 'clt', name: 'Lookup title fixture', objects: OBJECTS });
      manifest.register({ ...base, id: GONE_PACKAGE, namespace: 'clg', name: 'A package switched off', objects: [named(GONE)] });
    }, ['com.objectstack.engine.objectql']));
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS] }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    vi.spyOn((ql as any).logger ?? console, 'warn').mockImplementation(() => undefined);

    await ql.insert('sys_organization', { id: ORG, name: ORG, slug: 'clt' }, SYS);
    for (const id of Object.keys(OWNERS)) {
      await ql.insert('sys_user', { id, email: `${id}@clt.example`, name: `Name of ${id}`, email_verified: true }, SYS);
      await ql.insert('sys_member', { organization_id: ORG, user_id: id, role: 'member' }, SYS);
      await ql.insert('sys_user_permission_set', { user_id: id, permission_set: `set_${id}` }, SYS);
    }
    const row = async (object: string, data: Record<string, unknown>) => String((await ql.insert(object, data, SYS) as { id: string }).id);
    ids.ana = await row(PERSON, { code: 'P1', full_name: 'Ana', region: 'NA' });
    ids.hal = await row(PERSON, { code: 'P2', full_name: 'Hal', region: 'HIDDEN' });
    ids.left = await row(PERSON, { code: 'P3', full_name: 'Left', region: 'NA' });
    ids.ticket = await row(TICKET, { holder: ids.ana });
    ids.slot = await row(SLOT, { seats: 4 });
    ids.closed = await row(CLOSED, { name: 'Closed one' });
    ids.gone = await row(GONE, { name: 'Gone one' });
    const leave = (reason: string, employee: string, rest: Record<string, unknown> = {}) =>
      row(LEAVE, { reason, starts_at: '2026-12-16T01:00:00.000Z', employee, approver: employee, shown: employee, ...rest });
    ids.first = await leave('Holiday', ids.ana, {
      cover: [ids.ana, ids.hal], member: 'usr_clt_rows', ticket: ids.ticket, slot: ids.slot, closed: ids.closed, gone: ids.gone,
    });
    await leave('Sick', ids.hal, { parent: ids.first });
    await leave('Travel', ids.ana);
    ql.registry.disablePackage(GONE_PACKAGE);
  }, 60_000);

  afterAll(async () => {
    await kernel?.shutdown?.();
  });

  it.each(['employee', 'approver'])('%s: each event is titled by the name of the record it points at', async (field) => {
    expect((await feedOf('usr_clt_all', field)).titles).toEqual(['Ana', 'Ana', 'Hal']);
  });

  it('a user and a parent record are named too', async () => {
    expect((await feedOf('usr_clt_all', 'member')).titles).toEqual(['Name of usr_clt_rows', 'Sick', 'Travel']);
    expect((await feedOf('usr_clt_all', 'parent')).titles).toEqual(['Holiday', 'Holiday', 'Travel']);
  });

  it('the names are the same where the metadata service holds the object', async () => {
    const holding = (fields: unknown) => ({ get: async () => undefined, getObject: async () => ({ name: LEAVE, nameField: 'reason', fields }) });
    const fields = (ql.registry.getObject(LEAVE) as Record<string, any>).fields as Record<string, unknown>;
    expect((await feedOf('usr_clt_all', 'employee', holding(fields))).titles).toEqual(['Ana', 'Ana', 'Hal']);
    // Without the field, which another package may have added to the object.
    expect((await feedOf('usr_clt_all', 'employee', holding({ reason: text }))).titles).toEqual(['Ana', 'Ana', 'Hal']);
  });

  it('the names are read in one query, however many events there are', async () => {
    const find = vi.spyOn(driver, 'find');
    try {
      await feedOf('usr_clt_all', 'employee');
      expect(find.mock.calls.filter(([object]) => object === PERSON)).toHaveLength(1);
      find.mockClear();
      await feedOf('usr_clt_all', 'reason');
      await feedOf('usr_clt_all', 'cover');
      expect(find.mock.calls.filter(([object]) => object === PERSON), 'a title that names no person reads none').toHaveLength(0);
    } finally {
      find.mockRestore();
    }
  });

  describe('a record the owner may not be shown leaves neither its name nor its id', () => {
    it.each<[string, Owner, string[], string[]]>([
      ['its row', 'usr_clt_rows', ['Ana', 'Ana', 'Sick'], ['hal']],
      ['its name field', 'usr_clt_field', ['Holiday', 'Sick', 'Travel'], ['ana', 'hal']],
      ['its object', 'usr_clt_object', ['Holiday', 'Sick', 'Travel'], ['ana', 'hal']],
    ])('%s refused: the event has its own record\'s name', async (_name, owner, titles, hidden) => {
      for (const field of ['employee', 'approver']) {
        const feed = await feedOf(owner, field);
        expect(feed.titles).toEqual(titles);
        for (const key of hidden) expect(feed.body).not.toContain(ids[key]);
      }
    });

    it('the field that points at it withheld: expanding it gives the owner nothing', async () => {
      const feed = await feedOf('usr_clt_title', 'employee');
      expect(feed.titles).toEqual(['Holiday', 'Sick', 'Travel']);
      expect(feed.body).not.toContain(ids.ana);
      // Control: the person is theirs to read through another field.
      expect((await feedOf('usr_clt_title', 'approver')).titles).toEqual(['Ana', 'Ana', 'Hal']);
    });

    it('a deleted record', async () => {
      const id = String((await ql.insert(LEAVE, { reason: 'Course', starts_at: '2026-12-20T01:00:00.000Z', employee: ids.left }, SYS) as { id: string }).id);
      expect((await feedOf('usr_clt_all', 'employee')).titles).toContain('Left');
      // Past the engine, which would clear the field that points at it.
      await driver.delete(PERSON, ids.left!);
      try {
        const feed = await feedOf('usr_clt_all', 'employee');
        expect(feed.titles).toEqual(['Ana', 'Ana', 'Course', 'Hal']);
        expect(feed.body).not.toContain(ids.left);
      } finally {
        await driver.delete(LEAVE, id);
      }
    });

    it.each(['closed', 'gone'])('an object the data API does not serve (%s)', async (field) => {
      const feed = await feedOf('usr_clt_all', field);
      expect(feed.titles).toEqual(['Holiday', 'Sick', 'Travel']);
      expect(feed.body).not.toContain(ids[field]);
    });

    it('a record that is itself named by a reference: no id of the third record either', async () => {
      const feed = await feedOf('usr_clt_all', 'ticket');
      expect(feed.titles).toEqual(['Holiday', 'Sick', 'Travel']);
      expect(feed.body).not.toContain(ids.ticket);
      expect(feed.body).not.toContain(ids.ana);
    });

    it.each<Owner>(['usr_clt_all', 'usr_clt_object'])('a record that has no name but its id (%s)', async (owner) => {
      expect((ql.registry.getObject(SLOT) as Record<string, any>).nameField).toBe('id');
      const feed = await feedOf(owner, 'slot');
      expect(feed.titles).toEqual(['Holiday', 'Sick', 'Travel']);
      expect(feed.body).not.toContain(ids.slot);
    });

    it('a field that holds several records: the calendar on screen names none of them, and neither does the feed', async () => {
      const feed = await feedOf('usr_clt_all', 'cover');
      expect(feed.titles).toEqual(['Holiday', 'Sick', 'Travel']);
      expect(feed.body).not.toContain(ids.ana);
    });
  });

  it('a field whose author serves the name to a refused reader: the name, and never the floor that holds the id', async () => {
    expect((await feedOf('usr_clt_rows', 'shown')).titles).toEqual(['Ana', 'Ana', 'Hal']);
    // What the engine serves here is `Record #<id>` of the person.
    const floor = await feedOf('usr_clt_both', 'shown');
    expect(floor.titles).toEqual(['Holiday', 'Sick', 'Travel']);
    expect(floor.body).not.toContain(ids.ana);
    expect(floor.body).not.toContain(ids.hal);
  });

  it('an object named by a reference, in a view with no title field of its own', async () => {
    const schema = ql.registry.getObject(LEAVE) as Record<string, any>;
    const metadata = { get: async () => undefined, getObject: async () => ({ ...schema, nameField: 'employee' }) };
    expect((await feedOf('usr_clt_all', undefined, metadata)).titles).toEqual(['Ana', 'Ana', 'Hal']);
    const refused = await feedOf('usr_clt_object', undefined, metadata);
    expect(refused.body).not.toContain(ids.ana);
    expect(refused.body).not.toContain(ids.hal);
  });
});
