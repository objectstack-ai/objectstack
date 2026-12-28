// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A query over the activity stream's text answers as if a referenced record's
 * title were absent wherever the reader is not served that title: the query
 * side of the served-row rule in `activity-field-redaction.ts` ("A text
 * composed from a reference carries the referenced record's title"), held by
 * `parent-field-query-guard.ts` ("A referenced record's title").
 *
 * The rows are written by the real audit writer's CRUD mirror and every query
 * goes through the real engine middleware chain, with the guard mounted by
 * `AuditPlugin` itself. The one stand-in for behaviour is the security
 * service: its two field answers and its object-level read admission, per
 * reader. The platform objects a full deployment registers are stood in for
 * by their titles (`__tests__/system-stand-ins.ts`).
 *
 * ⚠️ Disclosure discipline: no test title states a value or a column.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { referenceTargetOf, type EngineAggregateOptions, type EngineQueryOptions } from '@objectstack/spec/data';
import { CLOUD_PROVIDED_OBJECT_NAMES } from '@objectstack/spec/system';

import { AuditPlugin } from './audit-plugin.js';
import {
  ACTIVITY_QUERY_GUARD,
  AUDIT_LOG_QUERY_GUARD,
  readerWithheldReferencedTitle,
  titleSourceFieldsOf,
} from './parent-field-query-guard.js';
import { referenceTitlesPerRead } from './activity-field-redaction.js';
import { servedFieldsPerRead } from './served-fields.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { PLATFORM_TARGET_STAND_INS } from './__tests__/system-stand-ins.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ACTIVITY = 'sys_activity';
/** Referenced; titled by `name`. */
const TARGET = 'rtq_target';
/** Referenced; titled by `title`. */
const CLOSED = 'rtq_closed';
/** Titled by `name`; tracks a lookup into {@link TARGET}. */
const TRACKED = 'rtq_tracked';
/** Titled by `name`; tracks a lookup into {@link CLOSED}. */
const TRACKED_CLOSED = 'rtq_tracked_closed';
/** Titled by `name`; tracks a lookup into {@link CLOSED} that declares `referenceNameVisible`. */
const TRACKED_VISIBLE = 'rtq_tracked_visible';
/** Titled by a lookup into {@link TARGET}. */
const TITLED = 'rtq_titled';

const HARNESS_PACKAGE = 'com.objectstack.audit.test.activity-reference-title-query';

const SYS = { isSystem: true } as const;
/** Served every field of every object but the two referenced titles; admitted to every object. */
const TITLE_WITHHELD = { userId: 'u_rtq_title', tenantId: 'org_1', positions: ['org_member'] };
/** Served every field of every object; refused {@link CLOSED}. */
const OBJECT_REFUSED = { userId: 'u_rtq_object', tenantId: 'org_1', positions: ['org_member'] };
/** Served every field of every object; the object-level admission of {@link CLOSED} throws. */
const ADMISSION_THROWS = { userId: 'u_rtq_throws', tenantId: 'org_1', positions: ['org_member'] };
/** Served every field of every object, admitted to every object. */
// An author: a query over the stream's text that names no parent can match a row about a stored
// metadata item, which a caller who may not author metadata is refused (`activity-stored-item-rows`).
const CONTROL = { userId: 'u_rtq_control', tenantId: 'org_1', positions: ['org_member'], systemPermissions: ['manage_metadata'] };

/** Synthetic titles. */
const T = { one: 'RTQTITLEONE81', two: 'RTQTITLETWO82', c1: 'RTQCLOSEDONE83', c2: 'RTQCLOSEDTWO84', none: 'RTQNOMATCH85' };

const lookup = (reference: string, extra: Record<string, unknown> = {}) =>
  ({ name: 'target', label: 'Target', type: 'lookup' as const, reference, trackHistory: true, ...extra });
const nameField = { name: 'name', label: 'Name', type: 'text' as const };
const objects = [
  { name: TARGET, label: 'Target', nameField: 'name', fields: { name: nameField } },
  {
    name: CLOSED, label: 'Closed', nameField: 'title',
    fields: { title: { name: 'title', label: 'Title', type: 'text' as const } },
  },
  { name: TRACKED, label: 'Tracked', nameField: 'name', fields: { name: nameField, target: lookup(TARGET) } },
  { name: TRACKED_CLOSED, label: 'Tracked Closed', nameField: 'name', fields: { name: nameField, target: lookup(CLOSED) } },
  {
    name: TRACKED_VISIBLE, label: 'Tracked Visible', nameField: 'name',
    fields: { name: nameField, target: lookup(CLOSED, { referenceNameVisible: true }) },
  },
  {
    // Values off, so its update is summarized by the record label.
    name: TITLED, label: 'Titled', nameField: 'target', enable: { fieldHistory: false },
    fields: { name: nameField, target: lookup(TARGET, { trackHistory: false }) },
  },
];

type Row = Record<string, any>;
type Ctx = EngineQueryOptions['context'];

/** A probe: the parent it pins, the column it names, and a value stored there about that parent. */
interface Probe {
  parent: string;
  column: 'summary' | 'record_label' | 'metadata';
  stored: string;
}

/** What {@link TITLE_WITHHELD} is not served: a referenced title, in each column that can carry one. */
const TITLE_PROBES: Probe[] = [
  { parent: TRACKED, column: 'summary', stored: T.two },
  { parent: TRACKED, column: 'metadata', stored: T.two },
  { parent: TITLED, column: 'record_label', stored: T.one },
];
/** What {@link OBJECT_REFUSED} is not served: a title of a record of an object it is refused. */
const OBJECT_PROBES: Probe[] = [
  { parent: TRACKED_CLOSED, column: 'summary', stored: T.c2 },
  { parent: TRACKED_CLOSED, column: 'metadata', stored: T.c2 },
];

const predicateWords = (columns: string[]) =>
  `[Security] Access denied: query on '${ACTIVITY}' references field(s) not readable by the caller: ${columns.join(', ')}.`;
const aggregateWords = (columns: string[]) =>
  `[Security] Field read denied: not permitted to aggregate [${columns.join(', ')}] on '${ACTIVITY}'.`;
const firstSentence = (message: string) => {
  const end = message.indexOf('. ');
  return end < 0 ? message : message.slice(0, end + 1);
};

/** The ADR-0112 envelope the engine's own refusal carries, and its words. */
async function expectRefused(probe: Promise<unknown>, words: string): Promise<void> {
  let thrown: any = null;
  try {
    await probe;
  } catch (err) {
    thrown = err;
  }
  expect(thrown, 'the query was answered instead of refused').not.toBeNull();
  expect(thrown.code).toBe('PERMISSION_DENIED');
  expect(thrown.status).toBe(403);
  expect(firstSentence(String(thrown.message))).toBe(words);
}

describe('an activity query answers as if a referenced title were absent wherever the reader is not served it', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;

  const allFields = (object: string): string[] =>
    Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as Record<string, unknown>);

  /** The double: the two field answers and the object-level read admission, per reader. */
  const security: {
    getReadableFields?: (object: string, context?: any) => Promise<string[] | undefined>;
    getQueryableFields: (object: string, context?: any) => Promise<string[] | undefined>;
    canReadObject: (object: string, context?: any) => Promise<boolean>;
    getReadFilter: () => Promise<Record<string, unknown> | undefined>;
  } = {
    async getReadableFields(object: string, context?: any): Promise<string[] | undefined> {
      const all = allFields(object);
      if (context?.userId === TITLE_WITHHELD.userId) {
        if (object === TARGET) return all.filter((f) => f !== 'name');
        if (object === CLOSED) return all.filter((f) => f !== 'title');
      }
      return all;
    },
    async getQueryableFields(object: string, context?: any): Promise<string[] | undefined> {
      return security.getReadableFields!(object, context);
    },
    async canReadObject(object: string, context?: any): Promise<boolean> {
      if (object !== CLOSED) return true;
      if (context?.userId === ADMISSION_THROWS.userId) throw new Error('admission unavailable');
      return context?.userId !== OBJECT_REFUSED.userId;
    },
    async getReadFilter(): Promise<Record<string, unknown> | undefined> {
      return undefined;
    },
  };

  const find = (context: Ctx, where: Record<string, unknown>, extra: EngineQueryOptions = {}) =>
    engine.find(ACTIVITY, { where, context, ...extra }) as Promise<Row[]>;
  const contains = (p: Probe, value: string, pinned = true) =>
    pinned ? { object_name: p.parent, [p.column]: { $contains: value } } : { [p.column]: { $contains: value } };
  const grouped = (context: Ctx, p: Probe) => {
    const options: EngineAggregateOptions = {
      where: { object_name: p.parent },
      groupBy: [p.column],
      aggregations: [{ function: 'count', alias: 'n' }],
      context,
    };
    return engine.aggregate(ACTIVITY, options);
  };

  /** Every way a query can select, count or order on the probe's column: each must be refused. */
  async function expectEveryQueryRefused(context: Ctx, p: Probe): Promise<void> {
    for (const value of [p.stored, T.none]) {
      await expectRefused(find(context, contains(p, value)), predicateWords([p.column]));
      await expectRefused(engine.count(ACTIVITY, { where: contains(p, value), context }), predicateWords([p.column]));
      await expectRefused(
        find(context, { object_name: p.parent }, { search: value, searchFields: [p.column] }),
        predicateWords([p.column]),
      );
    }
    await expectRefused(grouped(context, p), aggregateWords([p.column]));
    await expectRefused(
      find(context, { object_name: p.parent }, { orderBy: [{ field: p.column, order: 'asc' }] }),
      predicateWords([p.column]),
    );
  }

  /** A server-chosen search answers alike for a held and an absent value. */
  async function expectSearchAlike(context: Ctx, p: Probe): Promise<void> {
    const held = await find(context, { object_name: p.parent }, { search: p.stored });
    const absent = await find(context, { object_name: p.parent }, { search: T.none });
    expect(held).toHaveLength(absent.length);
  }

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.security-double',
      version: '0.0.0',
      init: async (ctx: any) => ctx.registerService('security', security),
      start: async () => {},
    } as any);
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    for (const object of [...objects, ...PLATFORM_TARGET_STAND_INS]) engine.registry.registerObject(object as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const insert = async (object: string, data: Row) => String((await engine.insert(object, data, { context: SYS })).id);
    const one = await insert(TARGET, { name: T.one });
    const two = await insert(TARGET, { name: T.two });
    const c1 = await insert(CLOSED, { title: T.c1 });
    const c2 = await insert(CLOSED, { title: T.c2 });
    const tracked = await insert(TRACKED, { name: 'tracked', target: one });
    await engine.update(TRACKED, { target: two }, { where: { id: tracked }, context: SYS });
    const trackedClosed = await insert(TRACKED_CLOSED, { name: 'closed', target: c1 });
    await engine.update(TRACKED_CLOSED, { target: c2 }, { where: { id: trackedClosed }, context: SYS });
    const trackedVisible = await insert(TRACKED_VISIBLE, { name: 'visible', target: c1 });
    await engine.update(TRACKED_VISIBLE, { target: c2 }, { where: { id: trackedVisible }, context: SYS });
    await insert(TITLED, { name: 'titled', target: one });
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
    }
  }, 30_000);

  it('control: at rest, every held value matches a row and an absent one matches none', async () => {
    const visible: Probe = { parent: TRACKED_VISIBLE, column: 'summary', stored: T.c2 };
    for (const p of [...TITLE_PROBES, ...OBJECT_PROBES, visible]) {
      expect((await find(SYS, contains(p, p.stored))).length, `${p.parent}.${p.column} at rest`).toBeGreaterThan(0);
      expect(await find(SYS, contains(p, T.none))).toHaveLength(0);
    }
  });

  describe('a reader not served the referenced title field', () => {
    for (const [i, p] of TITLE_PROBES.entries()) {
      it(`title-bearing column ${i + 1}: a filter, count, named search, grouping and sort are each refused, held value or not`, async () => {
        await expectEveryQueryRefused(TITLE_WITHHELD, p);
      });

      it(`title-bearing column ${i + 1}: a server-chosen search answers alike for a held and an absent value`, async () => {
        await expectSearchAlike(TITLE_WITHHELD, p);
      });
    }

    it('a column that holds no title is queried as before', async () => {
      const rows = await find(TITLE_WITHHELD, { object_name: TRACKED, changed_fields: { $contains: 'target' } });
      expect(rows.length).toBeGreaterThan(0);
    });

    it('a query naming no value-bearing column answers as before', async () => {
      expect((await find(TITLE_WITHHELD, { object_name: TRACKED })).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('a reader refused the referenced object', () => {
    for (const [i, p] of OBJECT_PROBES.entries()) {
      it(`title-bearing column ${i + 1}: a filter, count, named search, grouping and sort are each refused, held value or not`, async () => {
        await expectEveryQueryRefused(OBJECT_REFUSED, p);
      });

      it(`title-bearing column ${i + 1}: a server-chosen search answers alike for a held and an absent value`, async () => {
        await expectSearchAlike(OBJECT_REFUSED, p);
      });
    }

    it('a query that pins no parent is refused too, held value or not', async () => {
      const p = OBJECT_PROBES[0];
      for (const value of [p.stored, T.none]) {
        await expectRefused(find(OBJECT_REFUSED, contains(p, value, false)), predicateWords([p.column]));
      }
    });

    it('fail closed: an admission that cannot be had refuses as a refused object does', async () => {
      await expectEveryQueryRefused(ADMISSION_THROWS, OBJECT_PROBES[0]);
    });

    it('the same reader queries a parent whose referenced titles it is served, as before', async () => {
      const p = TITLE_PROBES[0];
      expect((await find(OBJECT_REFUSED, contains(p, p.stored))).length).toBeGreaterThan(0);
      expect(await find(OBJECT_REFUSED, contains(p, T.none))).toHaveLength(0);
    });
  });

  it('referenceNameVisible lifts the object-level refusal and never the field-level rule', async () => {
    const p: Probe = { parent: TRACKED_VISIBLE, column: 'summary', stored: T.c2 };
    expect((await find(OBJECT_REFUSED, contains(p, p.stored))).length).toBeGreaterThan(0);
    expect(await find(OBJECT_REFUSED, contains(p, T.none))).toHaveLength(0);
    await expectEveryQueryRefused(TITLE_WITHHELD, p);
  });

  it('control: a reader served every referenced title filters, groups, sorts and searches every column, pinned or not', async () => {
    for (const p of [...TITLE_PROBES, ...OBJECT_PROBES]) {
      expect((await find(CONTROL, contains(p, p.stored))).length).toBeGreaterThan(0);
      expect(await find(CONTROL, contains(p, T.none))).toHaveLength(0);
      expect((await find(CONTROL, contains(p, p.stored, false))).length).toBeGreaterThan(0);
      expect(await find(CONTROL, contains(p, T.none, false))).toHaveLength(0);
      expect((await find(CONTROL, { object_name: p.parent }, { search: p.stored })).length).toBeGreaterThan(0);
      expect((await grouped(CONTROL, p)).length).toBeGreaterThan(0);
    }
  });

  it('a reference into an unregistered cloud-only object does not refuse a query naming no parent', async () => {
    // The premise: a registered object here references a cloud-only object this runtime does not register.
    const reaches = (engine.registry.getAllObjects() as Array<{ name: string }>).some(({ name }) =>
      Object.values(((engine as any).getSchema(name)?.fields ?? {}) as Record<string, unknown>).some((def) => {
        let target: string | undefined;
        try { target = referenceTargetOf(def); } catch { target = undefined; }
        return !!target && CLOUD_PROVIDED_OBJECT_NAMES.includes(target) && !(engine as any).getSchema(target);
      }),
    );
    expect(reaches).toBe(true);
    const p = TITLE_PROBES[0];
    expect((await find(CONTROL, contains(p, p.stored, false))).length).toBeGreaterThan(0);
    expect(await find(CONTROL, contains(p, T.none, false))).toHaveLength(0);
  });

  it('a system read is not judged', async () => {
    const p = OBJECT_PROBES[0];
    expect((await find(SYS, contains(p, p.stored, false))).length).toBeGreaterThan(0);
  });

  it('without a security service the text is served whole, so a filter over it answers as before', async () => {
    const readable = security.getReadableFields;
    delete security.getReadableFields;
    try {
      const p = TITLE_PROBES[0];
      expect((await find(TITLE_WITHHELD, contains(p, p.stored))).length).toBeGreaterThan(0);
      expect(await find(TITLE_WITHHELD, contains(p, T.none))).toHaveLength(0);
    } finally {
      security.getReadableFields = readable;
    }
  });
});

describe("the guard's title-bearing columns and the fields it asks about", () => {
  it('are value-bearing columns of the activity stream, and none of the ledger', () => {
    expect(ACTIVITY_QUERY_GUARD.titleColumns.length).toBeGreaterThan(0);
    for (const column of ACTIVITY_QUERY_GUARD.titleColumns) expect(ACTIVITY_QUERY_GUARD.columns).toContain(column);
    expect(AUDIT_LOG_QUERY_GUARD.titleColumns).toEqual([]);
  });

  const platform = { type: 'lookup', reference: 'sys_user', hidden: true, readonly: true, system: true };
  const field = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra });

  it('asks about every field but a platform-maintained column', () => {
    const def = { name: 'o', fields: { name: field('text'), ref: field('lookup', { reference: 't' }), created_by: platform } };
    expect(titleSourceFieldsOf(def).sort()).toEqual(['name', 'ref']);
  });

  it('asks about a platform-maintained column the object is titled by or a milestone summary names', () => {
    const titledBy = { name: 'o', nameField: 'created_by', fields: { name: field('text'), created_by: platform } };
    expect(titleSourceFieldsOf(titledBy)).toContain('created_by');
    const token = {
      name: 'o', nameField: 'name',
      fields: { name: field('text'), status: field('text'), updated_by: platform },
      activityMilestones: [{ field: 'status', value: 'done', summary: 'Done by {updated_by}' }],
    };
    expect(titleSourceFieldsOf(token)).toContain('updated_by');
  });

  it('asks about nothing for a definition it cannot read', () => {
    expect(titleSourceFieldsOf(undefined)).toEqual([]);
    expect(titleSourceFieldsOf({ name: 'o' })).toEqual([]);
  });

  it('a reference into an object that is not registered serves no title, so the query is refused for a reader served every field', async () => {
    const schemas: Record<string, unknown> = {
      o: { name: 'o', nameField: 'name', fields: { name: field('text'), ref: field('lookup', { reference: 'gone' }) } },
      t: { name: 't', nameField: 'name', fields: { name: field('text') } },
      p: { name: 'p', nameField: 'name', fields: { name: field('text'), ref: field('lookup', { reference: 't' }) } },
    };
    const engine = { getSchema: (object: string) => schemas[object] };
    const security = {
      getReadableFields: async (object: string) => Object.keys((schemas[object] as any)?.fields ?? {}),
      getQueryableFields: async (object: string) => Object.keys((schemas[object] as any)?.fields ?? {}),
      canReadObject: async () => true,
    };
    const context = { userId: 'u', tenantId: 'org_1' };
    const titles = referenceTitlesPerRead(engine.getSchema, security, context, servedFieldsPerRead(security, context, undefined, 'test'));
    expect(await readerWithheldReferencedTitle(engine, titles, 'o')).toBe(true);
    expect(await readerWithheldReferencedTitle(engine, titles, 'p')).toBe(false);
  });

  it('a reference into an unregistered cloud-only object names no title on the query side; registered, it is judged as any other', async () => {
    const cloud = CLOUD_PROVIDED_OBJECT_NAMES[0];
    const schemas: Record<string, unknown> = {
      o: { name: 'o', nameField: 'name', fields: { name: field('text'), ref: field('lookup', { reference: cloud }) } },
    };
    const engine = { getSchema: (object: string) => schemas[object] };
    const withheldTitle = async (object: string) =>
      object === cloud ? [] : Object.keys((schemas[object] as any)?.fields ?? {});
    const security = { getReadableFields: withheldTitle, getQueryableFields: withheldTitle, canReadObject: async () => true };
    const context = { userId: 'u', tenantId: 'org_1' };
    const titlesNow = () => referenceTitlesPerRead(engine.getSchema, security, context, servedFieldsPerRead(security, context, undefined, 'test'));
    expect(await readerWithheldReferencedTitle(engine, titlesNow(), 'o')).toBe(false);
    schemas[cloud] = { name: cloud, nameField: 'name', fields: { name: field('text') } };
    expect(await readerWithheldReferencedTitle(engine, titlesNow(), 'o')).toBe(true);
  });
});
