// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0157 D4, D6, D8 — the working-day formula functions on the engine's
 * formula paths, counting through the real `WorkCalendarService` over the
 * calendar rows of each record's own organization.
 *
 * Pinned:
 *  - a formula field (`find`, `findOne`, the write response) counts over a
 *    weekend, a National Day week and a 调休 make-up Saturday, with the
 *    organization default and with a calendar named by code;
 *  - each row counts with its own organization's calendar;
 *  - a calendar refusal (D8: not maintained; D2: no default) reads `null` and
 *    logs ONE line naming the object, the field and the refusal — never a
 *    count on the weekly pattern or the wall clock;
 *  - a computed (stored) `datetime` field — the D6 write-time column — stores
 *    the count, and stores blank when the count is refused, the write itself
 *    going through (open point 1, the decision this card's contract review
 *    rules on);
 *  - the read counts through the service's cache, and sees an edit once the
 *    cache is dropped (as a calendar or exception write drops it);
 *  - a formula that calls none of the three reads no calendar at all;
 *  - the calendar code read from a text field of the record: two records with
 *    the same dates and different codes count differently, an empty code is the
 *    default, an unknown one is blank and named in the log, and each distinct
 *    calendar is loaded once per organization.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { WorkCalendarService } from './work-calendar-service.js';
import { setFormulaWorkCalendarService } from './formula-work-calendars.js';
import { WorkCalendarUnresolvedError } from '@objectstack/formula';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';

type Rec = Record<string, unknown>;

function makeRecordingLogger() {
  const warns: Array<{ message: string; meta: Rec | undefined }> = [];
  const l: any = {
    trace() {}, debug() {}, info() {}, error() {}, fatal() {},
    warn(message: string, meta?: Rec) { warns.push({ message: String(message), meta }); },
    child() { return l; },
  };
  return { logger: l, warns };
}

/** Rows keyed by object; shallow COPIES out. Equality filters only; counts every `find`. */
function makeStubDriver() {
  const stores = new Map<string, Map<string, Rec>>();
  const finds: string[] = [];
  const projections: Array<{ object: string; fields: string[] }> = [];
  const storeFor = (obj: string) => {
    let s = stores.get(obj);
    if (!s) { s = new Map(); stores.set(obj, s); }
    return s;
  };
  let nextId = 0;
  const matches = (row: Rec, where: unknown): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where as Rec)) {
      if (k.startsWith('$')) continue;
      const expected = (v && typeof v === 'object' && '$eq' in (v as Rec)) ? (v as Rec).$eq : v;
      if ((row[k] ?? null) !== (expected ?? null)) return false;
    }
    return true;
  };
  const driver = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    // A projection is honoured as a driver honours it: only the named columns come back.
    async find(object: string, ast: { where?: unknown; limit?: number; fields?: string[] }) {
      finds.push(object);
      if (Array.isArray(ast?.fields)) projections.push({ object, fields: [...ast.fields] });
      const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      const pick = (r: Rec): Rec => Array.isArray(ast?.fields)
        ? Object.fromEntries(ast.fields.filter((f) => f in r).map((f) => [f, r[f]]))
        : { ...r };
      return page.map(pick);
    },
    async findOne(object: string, ast: { where?: unknown }) {
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(object: string, data: Rec) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row: Rec = { ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Rec) {
      const s = storeFor(object);
      const cur = s.get(id);
      if (!cur) return null;
      const updated = { ...cur, ...data, id };
      s.set(id, updated);
      return { ...updated };
    },
    async updateMany() { return 0; },
    async upsert(object: string, data: Rec) { return this.create(object, data); },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: { where?: unknown }) { return (await this.find(object, ast)).length; },
    async bulkCreate(object: string, rows: Rec[]) { return Promise.all(rows.map((r) => this.create(object, r))); },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {},
    async rollback() {},
  };
  return { driver, storeFor, finds, projections };
}

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const PERIOD_FIELDS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
  .map((d) => `${d}_periods`);

/** The two calendar objects, as far as the service reads them. */
const SYS_WORK_CALENDAR = {
  name: 'sys_work_calendar',
  label: 'Working Calendar',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    organization_id: text('organization_id'),
    code: text('code'),
    timezone: text('timezone'),
    is_default: { name: 'is_default', label: 'Default', type: 'boolean' as const },
    maintained_from: { name: 'maintained_from', label: 'From', type: 'date' as const },
    maintained_through: { name: 'maintained_through', label: 'Through', type: 'date' as const },
    ...Object.fromEntries(PERIOD_FIELDS.map((f) => [f, text(f)])),
  },
};
const SYS_WORK_CALENDAR_EXCEPTION = {
  name: 'sys_work_calendar_exception',
  label: 'Calendar Exception',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    calendar: text('calendar'),
    date: { name: 'date', label: 'Date', type: 'date' as const },
    kind: text('kind'),
    periods: text('periods'),
  },
};

const cel = (source: string) => ({ dialect: 'cel', source });
/** A case object: formula fields over a start day and an opened instant, and one stored due time. */
const WD_CASE = {
  name: 'wd_case',
  label: 'Case',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    // The column a tenant-scoped object is served with: the row's own organization.
    organization_id: text('organization_id'),
    start: { name: 'start', label: 'Start', type: 'date' as const },
    opened_at: { name: 'opened_at', label: 'Opened', type: 'datetime' as const },
    due_day: { name: 'due_day', label: 'Due Day', type: 'formula' as const, expression: cel('addWorkingDays(record.start, 3)') },
    due_day_weekly: {
      name: 'due_day_weekly', label: 'Due Day (weekly only)', type: 'formula' as const,
      expression: cel("addWorkingDays(record.start, 3, 'weekly_only')"),
    },
    days_left: {
      name: 'days_left', label: 'Days Left', type: 'formula' as const,
      expression: cel("workingDaysBetween(record.start, '2026-10-10')"),
    },
    due_at_read: { name: 'due_at_read', label: 'Due (read)', type: 'formula' as const, expression: cel('addWorkingHours(record.opened_at, 2)') },
    // ADR-0157 D6: the write-time column a filter can compare with {now}.
    due_at: { name: 'due_at', label: 'Due At', type: 'datetime' as const, expression: cel('addWorkingHours(record.opened_at, 2)') },
    plain: { name: 'plain', label: 'Plain', type: 'formula' as const, expression: cel('addDays(record.start, 1)') },
  },
};

/** A leave request that names its working calendar in a text field of its own: the days, read and stored. */
const LEAVE_DAYS = 'workingDaysBetween(record.from, record.until, record.calendar_code)';
const WD_LEAVE = {
  name: 'wd_leave',
  label: 'Leave',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    organization_id: text('organization_id'),
    from: { name: 'from', label: 'From', type: 'date' as const },
    until: { name: 'until', label: 'Until', type: 'date' as const },
    calendar_code: text('calendar_code'),
    days: { name: 'days', label: 'Days', type: 'formula' as const, expression: cel(LEAVE_DAYS) },
    days_stored: { name: 'days_stored', label: 'Days (stored)', type: 'number' as const, expression: cel(LEAVE_DAYS) },
  },
};

const WEEKDAY = '09:00-12:00, 13:00-18:00';
const weekdays = { monday_periods: WEEKDAY, tuesday_periods: WEEKDAY, wednesday_periods: WEEKDAY, thursday_periods: WEEKDAY, friday_periods: WEEKDAY };
const calendarRow = (id: string, organization: string, code: string, isDefault: boolean, timezone = 'Asia/Shanghai'): Rec => ({
  id, organization_id: organization, code, timezone, is_default: isDefault,
  maintained_from: '2026-01-01', maintained_through: '2026-12-31', ...weekdays,
});
/** Shanghai wall clock → instant (UTC+8, no DST). */
const sh = (day: string, hm: string) => new Date(`${day}T${hm}:00+08:00`).toISOString();
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

async function makeRig(options: { defaultInOrgB?: boolean } = {}) {
  const { logger, warns } = makeRecordingLogger();
  const engine = new ObjectQL({ logger });
  const { driver, storeFor, finds, projections } = makeStubDriver();
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const obj of [SYS_WORK_CALENDAR, SYS_WORK_CALENDAR_EXCEPTION, WD_CASE, WD_LEAVE]) engine.registry.registerObject(obj as never, 'test');
  const service = new WorkCalendarService({
    // The tenant wall the security plugin applies in a kernel: the service's
    // elevated read under `tenantId` sees that organization's calendars only.
    getEngine: () => ({
      find: async (object: string, query: Record<string, unknown>) => {
        const tenant = (query.context as { tenantId?: string } | undefined)?.tenantId;
        const rows = await engine.find(object, query as never) as Rec[];
        return tenant === undefined ? rows : rows.filter((r) => r.organization_id === undefined || r.organization_id === tenant);
      },
    }),
    hasCalendarObject: () => Boolean(engine.registry.getObject('sys_work_calendar')),
    posture: () => 'isolated',
  });
  setFormulaWorkCalendarService(engine, service);
  // org_a: a CN default calendar with a National Day week and a 调休 make-up
  // Saturday, and the same weekly pattern with no exceptions under another code.
  const cals = storeFor('sys_work_calendar');
  cals.set('cal_cn', calendarRow('cal_cn', 'org_a', 'cn_mainland', true));
  cals.set('cal_weekly', calendarRow('cal_weekly', 'org_a', 'weekly_only', false));
  // org_b: its default counts in New York, with no exceptions.
  if (options.defaultInOrgB !== false) cals.set('cal_b', calendarRow('cal_b', 'org_b', 'us_office', true, 'America/New_York'));
  // The same code in both organizations: three days a week in org_a, one in org_b.
  const off = { monday_periods: null, tuesday_periods: null, wednesday_periods: null, thursday_periods: null, friday_periods: null };
  cals.set('cal_part_a', { ...calendarRow('cal_part_a', 'org_a', 'part_time', false), thursday_periods: null, friday_periods: null });
  cals.set('cal_part_b', { ...calendarRow('cal_part_b', 'org_b', 'part_time', false), ...off, monday_periods: WEEKDAY });
  const exceptions = storeFor('sys_work_calendar_exception');
  ['01', '02', '03', '04', '05', '06', '07'].forEach((d) => {
    exceptions.set(`ex_${d}`, { id: `ex_${d}`, organization_id: 'org_a', calendar: 'cal_cn', date: `2026-10-${d}`, kind: 'off', periods: null });
  });
  exceptions.set('ex_10', { id: 'ex_10', organization_id: 'org_a', calendar: 'cal_cn', date: '2026-10-10', kind: 'on', periods: WEEKDAY });
  const faultLines = (field: string, object = 'wd_case') => warns.filter((w) => w.meta?.object === object && w.meta?.field === field);
  return { engine, service, storeFor, finds, projections, warns, faultLines };
}

type Rig = Awaited<ReturnType<typeof makeRig>>;

describe('ADR-0157 D4 — working-day formula fields count with the organization calendar', () => {
  let rig: Rig;
  beforeEach(async () => { rig = await makeRig(); });

  it('a read steps over the National Day week and onto the 调休 Saturday; the weekly-only calendar does not (CONTROL)', async () => {
    rig.storeFor('wd_case').set('c1', { id: 'c1', organization_id: 'org_a', start: '2026-09-30', opened_at: sh('2026-09-30', '17:00') });
    const [row] = await rig.engine.find('wd_case', {} as never) as Rec[];
    expect(iso(row!.due_day)).toBe('2026-10-10T00:00:00.000Z');
    expect(iso(row!.due_day_weekly)).toBe('2026-10-05T00:00:00.000Z');
    expect(row!.days_left).toBe(3);
    expect(iso(row!.due_at_read)).toBe(sh('2026-10-08', '10:00'));
    expect(rig.warns, JSON.stringify(rig.warns)).toEqual([]);
  });

  it('a weekend: Friday + 3 working days is Wednesday, on findOne too', async () => {
    rig.storeFor('wd_case').set('c2', { id: 'c2', organization_id: 'org_a', start: '2026-09-18' });
    const row = await rig.engine.findOne('wd_case', { where: { id: 'c2' } } as never) as Rec;
    expect(iso(row.due_day)).toBe('2026-09-23T00:00:00.000Z');
  });

  it("each row counts with its own organization's default calendar", async () => {
    rig.storeFor('wd_case').set('ca', { id: 'ca', organization_id: 'org_a', start: '2026-09-30' });
    rig.storeFor('wd_case').set('cb', { id: 'cb', organization_id: 'org_b', start: '2026-09-30' });
    const rows = await rig.engine.find('wd_case', {} as never) as Rec[];
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(iso(byId.ca!.due_day)).toBe('2026-10-10T00:00:00.000Z');
    // org_b keeps no National Day: Wednesday + 3 = Monday.
    expect(iso(byId.cb!.due_day)).toBe('2026-10-05T00:00:00.000Z');
  });

  it('a projection that leaves organization_id out still counts each row in its own organization', async () => {
    // A read across organizations names no tenant, so the row's own column is
    // the only organization there is: the formula projection widens to every
    // stored column, organization_id included, and cuts it back off the answer.
    rig.storeFor('wd_case').set('ca', { id: 'ca', organization_id: 'org_a', start: '2026-09-30' });
    rig.storeFor('wd_case').set('cb', { id: 'cb', organization_id: 'org_b', start: '2026-09-30' });
    const rows = await rig.engine.find('wd_case', { fields: ['id', 'due_day'] } as never) as Rec[];
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(iso(byId.ca!.due_day)).toBe('2026-10-10T00:00:00.000Z');
    expect(iso(byId.cb!.due_day)).toBe('2026-10-05T00:00:00.000Z');
    expect(byId.ca).not.toHaveProperty('organization_id');
    // The driver was asked for the column: the row named its organization.
    expect(rig.projections.find((p) => p.object === 'wd_case')?.fields).toContain('organization_id');
  });

  it('the write response counts too', async () => {
    const created = await rig.engine.insert('wd_case', { organization_id: 'org_a', start: '2026-09-30' }) as Rec;
    expect(iso(created.due_day)).toBe('2026-10-10T00:00:00.000Z');
  });
});

describe('ADR-0157 D8 — a refused count reads null and says so once', () => {
  it('past maintained_through: null, and one line naming the object, the field and the refusal', async () => {
    const rig = await makeRig();
    rig.storeFor('wd_case').set('late', { id: 'late', organization_id: 'org_a', start: '2026-12-30' });
    rig.storeFor('wd_case').set('late2', { id: 'late2', organization_id: 'org_a', start: '2026-12-29' });
    const rows = await rig.engine.find('wd_case', {} as never) as Rec[];
    for (const row of rows) expect(row.due_day).toBeNull();
    const lines = rig.faultLines('due_day');
    expect(lines).toHaveLength(1);
    expect(String(lines[0]!.meta?.error)).toContain("Working calendar 'cn_mainland' is maintained from 2026-01-01 through 2026-12-31");
    // The formula that calls none of the three still evaluates (CONTROL).
    expect(iso(rows[0]!.plain)).toBe('2026-12-31T00:00:00.000Z');
  });

  it('no default calendar in the organization: null and the no-default refusal, never a wall-clock count', async () => {
    const rig = await makeRig({ defaultInOrgB: false });
    rig.storeFor('wd_case').set('cb', { id: 'cb', organization_id: 'org_b', start: '2026-09-30' });
    const [row] = await rig.engine.find('wd_case', {} as never) as Rec[];
    expect(row!.due_day).toBeNull();
    expect(String(rig.faultLines('due_day')[0]?.meta?.error)).toContain('No working calendar is marked as the default');
  });

  it('a kernel with no calendar service refuses the same way', async () => {
    const rig = await makeRig();
    setFormulaWorkCalendarService(rig.engine, undefined);
    rig.storeFor('wd_case').set('c1', { id: 'c1', organization_id: 'org_a', start: '2026-09-30' });
    const [row] = await rig.engine.find('wd_case', {} as never) as Rec[];
    expect(row!.due_day).toBeNull();
    expect(String(rig.faultLines('due_day')[0]?.meta?.error)).toContain('No working calendar is marked as the default');
  });
});

describe('ADR-0157 D6, open point 1 — the write-time due column', () => {
  it('stores the count on the write, so a filter compares a stored datetime', async () => {
    const rig = await makeRig();
    const created = await rig.engine.insert('wd_case', { organization_id: 'org_a', opened_at: sh('2026-10-09', '17:00') }) as Rec;
    const stored = rig.storeFor('wd_case').get(String(created.id))!;
    expect(iso(stored.due_at)).toBe(sh('2026-10-10', '10:00'));
  });

  it('a refused count stores blank and the write goes through, with one line naming the field', async () => {
    const rig = await makeRig();
    const created = await rig.engine.insert('wd_case', { organization_id: 'org_a', opened_at: sh('2026-12-31', '17:00') }) as Rec;
    const stored = rig.storeFor('wd_case').get(String(created.id))!;
    expect(stored).toBeDefined();
    expect(stored.due_at ?? null).toBeNull();
    expect(String(rig.faultLines('due_at')[0]?.meta?.error)).toContain('maintained from 2026-01-01 through 2026-12-31');
  });
});

describe('ADR-0157 D2 — the calendar code read from a text field of the record', () => {
  // Friday 2026-09-04 to Friday 2026-09-11: five days by the default, three part-time.
  const week = { from: '2026-09-04', until: '2026-09-11' };
  const put = (rig: Rig, id: string, code: unknown, organization = 'org_a') =>
    rig.storeFor('wd_leave').set(id, { id, organization_id: organization, ...week, calendar_code: code });
  const daysById = async (rig: Rig, query: Rec = {}) =>
    Object.fromEntries((await rig.engine.find('wd_leave', query as never) as Rec[]).map((row) => [row.id, row.days]));
  const calendarReads = (rig: Rig) => rig.finds.filter((object) => object === 'sys_work_calendar').length;

  it('two records with the same dates and different codes count differently; an empty code is the default', async () => {
    const rig = await makeRig();
    put(rig, 'full', 'cn_mainland');
    put(rig, 'part', 'part_time');
    put(rig, 'none', null);
    put(rig, 'blank', '');
    expect(await daysById(rig)).toEqual({ full: 5, part: 3, none: 5, blank: 5 });
    expect(await daysById(rig, { fields: ['id', 'days'] })).toEqual({ full: 5, part: 3, none: 5, blank: 5 });
    expect(((await rig.engine.findOne('wd_leave', { where: { id: 'part' } } as never)) as Rec).days).toBe(3);
    expect(rig.warns, JSON.stringify(rig.warns)).toEqual([]);
  });

  it.each(['mars', '__proto__', 'constructor'])('a code no calendar has (%s) is blank and named in the log, never the default', async (code) => {
    const rig = await makeRig();
    put(rig, 'lost', code);
    put(rig, 'part', 'part_time');
    expect(await daysById(rig)).toEqual({ lost: null, part: 3 });
    const lines = rig.faultLines('days', 'wd_leave');
    expect(lines).toHaveLength(1);
    expect(String(lines[0]!.meta?.error)).toContain(`'${code}'`);
  });

  it('each unknown code is named once, also after the field met another refusal; fifty at most', async () => {
    const rig = await makeRig();
    rig.storeFor('wd_leave').set('late', { id: 'late', organization_id: 'org_a', from: '2026-12-30', until: '2027-01-05', calendar_code: 'part_time' });
    put(rig, 'm1', 'mars');
    put(rig, 'm2', 'mars');
    put(rig, 'v', 'venus');
    await daysById(rig);
    await daysById(rig);
    const named = () => rig.faultLines('days', 'wd_leave').map((line) => String(line.meta?.error).split("'")[1]);
    expect(named().sort()).toEqual(['mars', 'part_time', 'venus']);
    for (let i = 0; i < 60; i += 1) put(rig, `x${i}`, `code_${i}`);
    await daysById(rig);
    expect(named()).toHaveLength(51);
  });

  it('a date past the maintained span of the named calendar is blank (D8)', async () => {
    const rig = await makeRig();
    rig.storeFor('wd_leave').set('late', { id: 'late', organization_id: 'org_a', from: '2026-12-30', until: '2027-01-05', calendar_code: 'part_time' });
    expect(await daysById(rig)).toEqual({ late: null });
    expect(String(rig.faultLines('days', 'wd_leave')[0]?.meta?.error)).toContain("Working calendar 'part_time' is maintained from");
  });

  it('two organizations with the same code each count with their own calendar, and with their own default', async () => {
    const rig = await makeRig({ defaultInOrgB: false });
    put(rig, 'a', 'part_time');
    put(rig, 'b', 'part_time', 'org_b');
    // org_a has both, org_b has neither: nothing is borrowed.
    put(rig, 'b_other', 'cn_mainland', 'org_b');
    put(rig, 'b_none', null, 'org_b');
    expect(await daysById(rig)).toEqual({ a: 3, b: 1, b_other: null, b_none: null });
  });

  it('a list of many records loads each distinct calendar once', async () => {
    const rig = await makeRig();
    const codes = ['cn_mainland', 'part_time', 'weekly_only', 'mars', null];
    for (let i = 0; i < 200; i += 1) put(rig, `r${i}`, codes[i % codes.length]);
    await daysById(rig);
    // Four codes and the default; the unknown one too is asked once for the list.
    expect(calendarReads(rig)).toBe(5);
    await daysById(rig);
    // Served from the cache; only the refusal is asked again, as ever.
    expect(calendarReads(rig)).toBe(6);
  });

  it('a list whose records each name a different unknown code reads the calendar table once', async () => {
    const rig = await makeRig();
    for (let i = 0; i < 200; i += 1) put(rig, `r${i}`, `code_${i}`);
    expect(Object.values(await daysById(rig))).toEqual(Array(200).fill(null));
    expect(calendarReads(rig)).toBe(1);
    expect(String(rig.faultLines('days', 'wd_leave')[0]?.meta?.error)).toBe(new WorkCalendarUnresolvedError('not_found', 'code_0').message);
    // A calendar the list names beside them is still counted with: the codes, then that calendar.
    put(rig, 'part', 'part_time');
    expect((await daysById(rig)).part).toBe(3);
    expect(calendarReads(rig)).toBe(3);
  });

  it('a list whose records all name a code does not read the default', async () => {
    const rig = await makeRig();
    put(rig, 'part', 'part_time');
    await daysById(rig);
    expect(calendarReads(rig)).toBe(1);
  });

  it('a stored column counts with the code of the write, and counts again when only the code changes', async () => {
    const rig = await makeRig();
    const stored = (id: string) => rig.storeFor('wd_leave').get(id)!.days_stored ?? null;
    const made = await rig.engine.insert('wd_leave', [
      { id: 'w1', organization_id: 'org_a', ...week, calendar_code: 'part_time' },
      { id: 'w2', organization_id: 'org_a', ...week },
      { id: 'w3', organization_id: 'org_b', ...week, calendar_code: 'part_time' },
    ]) as Rec[];
    expect(made.map((row) => [row.days, row.days_stored])).toEqual([[3, 3], [5, 5], [1, 1]]);
    expect(['w1', 'w2', 'w3'].map(stored)).toEqual([3, 5, 1]);
    for (const [code, days] of [['cn_mainland', 5], ['part_time', 3], [null, 5], ['mars', null], ['part_time', 3]] as const) {
      const answer = await rig.engine.update('wd_leave', { id: 'w1', calendar_code: code }, {} as never) as Rec;
      expect(stored('w1'), String(code)).toBe(days);
      expect(answer.days, String(code)).toBe(days);
    }
    expect(String(rig.faultLines('days_stored', 'wd_leave')[0]?.meta?.error)).toContain("'mars'");
  });

  it('the backfill of stored columns counts each row with its own code', async () => {
    const rig = await makeRig();
    const rows = [['part_time', 'org_a'], [null, 'org_a'], ['part_time', 'org_b']].map(([calendar_code, organization_id], i) => ({ id: `b${i}`, organization_id, ...week, calendar_code }));
    expect((await rig.engine.computeStoredExpressionsOver('wd_leave', rows)).map((values) => values.days_stored)).toEqual([3, 5, 1]);
  });
});

describe('ADR-0157 D2 — the read counts through the service cache', () => {
  it('serves the cached calendar until the cache is dropped, then reads the edit', async () => {
    const rig = await makeRig();
    rig.storeFor('wd_case').set('c1', { id: 'c1', organization_id: 'org_a', start: '2026-09-30' });
    expect(iso(((await rig.engine.find('wd_case', {} as never)) as Rec[])[0]!.due_day)).toBe('2026-10-10T00:00:00.000Z');
    // An administrator adds a holiday on 2026-10-08, straight into the store.
    rig.storeFor('sys_work_calendar_exception').set('ex_08', {
      id: 'ex_08', organization_id: 'org_a', calendar: 'cal_cn', date: '2026-10-08', kind: 'off', periods: null,
    });
    expect(iso(((await rig.engine.find('wd_case', {} as never)) as Rec[])[0]!.due_day)).toBe('2026-10-10T00:00:00.000Z');
    // A calendar or exception write drops the cache (the service's write hooks).
    rig.service.invalidate();
    expect(iso(((await rig.engine.find('wd_case', {} as never)) as Rec[])[0]!.due_day)).toBe('2026-10-12T00:00:00.000Z');
  });

  it('a plan that calls none of the three reads no calendar', async () => {
    const rig = await makeRig();
    rig.storeFor('wd_case').set('c1', { id: 'c1', organization_id: 'org_a', start: '2026-09-30' });
    await rig.engine.find('wd_case', { fields: ['id', 'plain'] } as never);
    expect(rig.finds.filter((o) => o.startsWith('sys_work_calendar'))).toEqual([]);
  });
});

describe('ADR-0157 D4 — booted through ObjectQLPlugin, the formula reads the kernel calendar service', () => {
  it("the plugin installs its calendar service for the engine the formula paths reach through their host's facade", async () => {
    const { logger } = makeRecordingLogger();
    const engine = new ObjectQL({ logger });
    const { driver, storeFor } = makeStubDriver();
    engine.registerDriver(driver as never, true);
    for (const obj of [SYS_WORK_CALENDAR, SYS_WORK_CALENDAR_EXCEPTION, WD_CASE]) engine.registry.registerObject(obj as never, 'test');
    storeFor('sys_work_calendar').set('cal_cn', calendarRow('cal_cn', 'org_a', 'cn_mainland', true));
    ['01', '02', '03', '04', '05', '06', '07'].forEach((d) => {
      storeFor('sys_work_calendar_exception').set(`ex_${d}`, { id: `ex_${d}`, organization_id: 'org_a', calendar: 'cal_cn', date: `2026-10-${d}`, kind: 'off', periods: null });
    });
    storeFor('sys_work_calendar_exception').set('ex_10', { id: 'ex_10', organization_id: 'org_a', calendar: 'cal_cn', date: '2026-10-10', kind: 'on', periods: WEEKDAY });
    storeFor('wd_case').set('c1', { id: 'c1', organization_id: 'org_a', start: '2026-09-30' });
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    try {
      await kernel.use(new ObjectQLPlugin({ ql: engine }));
      await kernel.bootstrap();
      expect(kernel.getService('objectql')).toBe(engine);
      const [row] = await engine.find('wd_case', {} as never) as Rec[];
      // Counted on the kernel's own service: over the National Day week onto the 调休 Saturday.
      expect(iso(row!.due_day)).toBe('2026-10-10T00:00:00.000Z');
    } finally {
      if (kernel.getState() === 'running') await kernel.shutdown();
    }
  });
});
