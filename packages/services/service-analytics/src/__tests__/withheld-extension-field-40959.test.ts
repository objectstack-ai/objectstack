// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A dataset over a field a DISABLED package contributes: the analytics
 * refusal names that package instead of calling the field a typo.
 *
 * Package P extends Q's object `crm_expense` with `crm_project` (text) and
 * `crm_hours` (number). A dataset saved while P was on names both. Disabling P
 * withholds them from the served object, so every analytics field gate
 * refuses a query over them. The refusal stays what the data door answers for
 * the same field — `INVALID_FIELD` / 400 with `field`, `object` and `param` —
 * but its sentence used to be the typo one ("which object … does not have …
 * known fields: …", "check the spelling", "point its `field` at one of the
 * object's fields, or remove the dimension"): advice that, followed, deletes
 * the column re-enabling P is meant to bring back. The sentence naming P
 * tells its caller the field exists, so it is served only to a caller the
 * security service admits both to the object that owns the field
 * (`canReadObject`) and to that withheld field
 * (`getMetadataReadableWithheldFields`), the two answers the object schema
 * keeps a `_withheldFields` entry by; a caller admitted to the object alone
 * keeps the typo sentence, and one not admitted to the object is answered by
 * the read admission, before any field is judged. Pinned here, on a REAL
 * `ObjectQL` engine over a real `SqlDriver` (SQLite) with a real
 * `SchemaRegistry` package disable, through `AnalyticsServicePlugin`'s own
 * wiring, both strategies:
 *
 *   - THE PIN (admitted caller): with P off, a dimension, a measure, a
 *     runtime filter, a relationship-path dimension into the extended object,
 *     the cube door's inferred dimension, the cube door's SQL echo, a dataset
 *     `include` over a relationship field P adds and the cube door's hop
 *     through it are each refused with their old envelope
 *     (`INVALID_FIELD` / 400, `DATASET_INVALID` / 400 for the `include`) and
 *     a sentence naming P and the re-enable, with no field list;
 *   - THE REFUSED PIN: the same reads for a caller the security service does
 *     not admit (an answer without the field, `undefined`, a throw, a service
 *     without the member) keep the same envelope and the typo sentence, and
 *     name no package;
 *   - THE OBJECT PIN: a caller admitted to the withheld field but not to the
 *     object that owns it gets the read admission's `PERMISSION_DENIED` / 403
 *     on every read, which names no field and no package;
 *   - THE DISCLOSURE'S OBJECT HALF: no door reaches the disclosure question
 *     for such a caller, so the question is asked directly: it takes both
 *     answers, and is refused where the object's is a denial or a throw;
 *   - THE PER-FIELD AND CONTEXT PINS: the security double answers per caller
 *     and per field, so a caller admitted to one withheld field and not to
 *     another is told the package for the first alone, every question is
 *     asked with the context the door was handed, and another caller on the
 *     same reads keeps the typo sentence;
 *   - REFUSING CONTROL: with P off, a misspelt field keeps the typo sentence
 *     and names no package, for an admitted caller too;
 *   - CONTROL: with P on, every one of those queries is served;
 *   - THE DURATION PINS: a duration measure's `duration.from` and
 *     `duration.to` are judged at the query door as a measure's `field` is,
 *     on an inline dataset and on a registered (stored) one, through the
 *     query, dataset and SQL echo doors: with P off a column P adds is
 *     refused `INVALID_FIELD` / 400 with the measure envelope and no rows,
 *     the package sentence for an admitted caller and the typo sentence for
 *     every other caller the object admits; a misspelt column is refused `INVALID_FIELD` / 400 with
 *     the typo sentence, with P off and on; with P on, and with P off for a
 *     duration over the object's own fields, nothing changes.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const Q = 'com.example.expenses40959';
const P = 'com.example.projects40959';
const EXPENSE = 'crm_expense';
const TRIP = 'crm_trip';

const quiet: any = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

const STRATEGIES = [
  { label: 'native SQL', capabilities: undefined },
  { label: 'ObjectQL', capabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) },
] as const;

const CONTEXT = { userId: 'u_member', permissions: ['member_default'] } as ExecutionContext;
/** A second caller, who may read every object and is told of no withheld field. */
const OTHER = { userId: 'u_other', permissions: ['member_default'] } as ExecutionContext;

/** How the security double answers `getMetadataReadableWithheldFields`. */
type WithheldAdmission = 'admit' | 'refuse' | 'undefined' | 'throw' | 'absent';

const EXPENSES = DatasetSchema.parse({
  name: 'crm_expense_by_project',
  label: 'Expenses by project',
  object: EXPENSE,
  dimensions: [
    { name: 'project', label: 'Project', field: 'crm_project', type: 'string' },
    { name: 'projcet', label: 'Typo', field: 'crm_projcet', type: 'string' },
  ],
  measures: [
    { name: 'row_count', label: 'Rows', aggregate: 'count' },
    { name: 'hours', label: 'Hours', aggregate: 'sum', field: 'crm_hours' },
  ],
});

const TRIPS = DatasetSchema.parse({
  name: 'crm_trip_by_project',
  label: 'Trips by project',
  object: TRIP,
  include: ['expense'],
  dimensions: [{ name: 'project', label: 'Project', field: 'expense.crm_project', type: 'string' }],
  measures: [{ name: 'row_count', label: 'Rows', aggregate: 'count' }],
});

/** A dataset joining through the relationship field P adds (`crm_first_trip`, a lookup to the trip). */
const FIRST_TRIPS = DatasetSchema.parse({
  name: 'crm_expense_by_first_trip',
  label: 'Expenses by first trip',
  object: EXPENSE,
  include: ['crm_first_trip'],
  dimensions: [{ name: 'trip', label: 'Trip', field: 'crm_first_trip.title', type: 'string' }],
  measures: [{ name: 'row_count', label: 'Rows', aggregate: 'count' }],
});

/** Duration measures over the columns P adds (`crm_started`, `crm_ended`) and over the object's own (`opened_at`, `closed_at`). */
const durationsBody = (name: string) => ({
  name,
  label: 'Expense durations',
  object: EXPENSE,
  dimensions: [{ name: 'expense', label: 'Expense', field: 'name', type: 'string' }],
  measures: [
    { name: 'active_hours', label: 'Active', aggregate: 'avg', duration: { from: 'crm_started', to: 'crm_ended', unit: 'hours' } },
    { name: 'until_end_hours', label: 'Until end', aggregate: 'avg', duration: { from: 'opened_at', to: 'crm_ended', unit: 'hours' } },
    { name: 'lifetime_hours', label: 'Lifetime', aggregate: 'avg', duration: { from: 'opened_at', to: 'closed_at', unit: 'hours' } },
  ],
});
/** Duration measures whose `from` or `to` no contributor declares. */
const durationTyposBody = (name: string) => ({
  name,
  label: 'Expense duration typos',
  object: EXPENSE,
  dimensions: [{ name: 'expense', label: 'Expense', field: 'name', type: 'string' }],
  measures: [
    { name: 'typo_from_hours', label: 'Typo from', aggregate: 'avg', duration: { from: 'crm_strated', to: 'closed_at', unit: 'hours' } },
    { name: 'typo_to_hours', label: 'Typo to', aggregate: 'avg', duration: { from: 'opened_at', to: 'crm_endde', unit: 'hours' } },
  ],
});
const INLINE_DURATIONS = DatasetSchema.parse(durationsBody('crm_expense_durations'));
const STORED_DURATIONS = DatasetSchema.parse(durationsBody('crm_expense_durations_stored'));
const INLINE_DURATION_TYPOS = DatasetSchema.parse(durationTyposBody('crm_expense_duration_typos'));
const STORED_DURATION_TYPOS = DatasetSchema.parse(durationTyposBody('crm_expense_duration_typos_stored'));

/** A `protocol` service answering one pending seed draft of the expense object, which routes `previewDrafts` onto the draft preview. */
const pendingSeedProtocol = {
  getMetaItems: async () => [{ name: 'crm_expense_seed', object: EXPENSE }],
  getMetaItem: async () => ({
    item: {
      records: [{
        id: 's1', name: 's1', opened_at: '2026-03-01T08:00:00.000Z', closed_at: '2026-03-01T12:00:00.000Z',
        crm_started: '2026-03-01T09:00:00.000Z', crm_ended: '2026-03-01T11:00:00.000Z',
      }],
    },
  }),
};

interface Refusal extends Error { code?: string; status?: number; field?: string; object?: string; param?: string }

/** One query's answer: its rows, or its refusal's envelope. */
async function outcome(call: () => Promise<unknown>): Promise<any> {
  try {
    const served: any = await call();
    return { rows: served?.rows, sql: served?.sql };
  } catch (e) {
    const r = e as Refusal;
    return { code: r.code, status: r.status, field: r.field, object: r.object, param: r.param, message: String(r.message) };
  }
}

describe.each(STRATEGIES)('a query over a field a disabled package withholds — $label strategy', ({ capabilities }) => {
  let engine: ObjectQL;
  let service: AnalyticsService;
  let admission: WithheldAdmission = 'admit';
  /** The withheld fields {@link CONTEXT} is told of under `'admit'`: all of them, or these. */
  let fieldGrant: 'all' | readonly string[] = 'all';
  /** The objects {@link CONTEXT} may not read, or `'throw'`: the read admission cannot be decided. */
  let objectRefused: readonly string[] | 'throw' = [];
  /** Every question the security double was asked, with the context it was asked with. */
  const questions: Array<{ ask: string; object: string; context: unknown }> = [];

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine = new ObjectQL({ logger: quiet } as any);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registerApp({
      id: Q, name: 'expenses', version: '1.0.0', namespace: 'crm', type: 'app',
      objects: [
        {
          name: EXPENSE, label: 'Expense',
          fields: {
            name: { name: 'name', label: 'Name', type: 'text' },
            amount: { name: 'amount', label: 'Amount', type: 'number' },
            opened_at: { name: 'opened_at', label: 'Opened', type: 'datetime' },
            closed_at: { name: 'closed_at', label: 'Closed', type: 'datetime' },
          },
        },
        { name: TRIP, label: 'Trip', fields: { title: { name: 'title', label: 'Title', type: 'text' }, expense: { name: 'expense', label: 'Expense', type: 'lookup', reference: EXPENSE } } },
      ],
    } as any);
    engine.registerApp({
      id: P, name: 'projects', version: '1.0.0', namespace: 'crm', type: 'app', dependencies: { [Q]: '^1.0.0' },
      objectExtensions: [{
        extend: EXPENSE,
        fields: {
          crm_project: { name: 'crm_project', label: 'Project', type: 'text' },
          crm_hours: { name: 'crm_hours', label: 'Hours', type: 'number' },
          crm_first_trip: { name: 'crm_first_trip', label: 'First trip', type: 'lookup', reference: TRIP },
          crm_started: { name: 'crm_started', label: 'Started', type: 'datetime' },
          crm_ended: { name: 'crm_ended', label: 'Ended', type: 'datetime' },
        },
      }],
    } as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    await engine.insert(TRIP, { id: 't0', title: 't0' } as any);
    await engine.insert(EXPENSE, {
      id: 'e1', name: 'e1', amount: 10, crm_project: 'apollo', crm_hours: 3, crm_first_trip: 't0',
      opened_at: '2026-03-01T08:00:00.000Z', closed_at: '2026-03-01T12:00:00.000Z',
      crm_started: '2026-03-01T09:00:00.000Z', crm_ended: '2026-03-01T11:00:00.000Z',
    } as any);
    await engine.insert(TRIP, { id: 't1', title: 't1', expense: 'e1' } as any);

    // Every caller may read every served field: the refusal below is the
    // package's, not a permission's.
    const fieldsOf = async (object: string) => Object.keys(engine.registry.getObject(object)?.fields ?? {});
    const userOf = (context: unknown) => (context as { userId?: unknown } | undefined)?.userId;
    // The object read admission answers by the context it is handed: a caller
    // it does not know (no context, another one) reads nothing, and CONTEXT
    // reads every object but `objectRefused`.
    const canReadObject = async (object: string, context?: unknown) => {
      questions.push({ ask: 'canReadObject', object, context });
      if (objectRefused === 'throw') throw new Error('security service unavailable');
      if (userOf(context) === OTHER.userId) return true;
      return userOf(context) === CONTEXT.userId && !objectRefused.includes(object);
    };
    const base = { canReadObject, getReadableFields: fieldsOf, getQueryableFields: fieldsOf, getReadFilter: async () => undefined };
    // The withheld-field disclosure answer, per `admission` and per field: for
    // CONTEXT alone, every withheld name of the object (or `fieldGrant`'s),
    // none, `undefined`, a throw, or no member at all; any other context is
    // told of none.
    const withheldNames = async (object: string, context?: unknown) => {
      questions.push({ ask: 'getMetadataReadableWithheldFields', object, context });
      if (admission === 'throw') throw new Error('security service unavailable');
      if (admission === 'undefined') return undefined;
      if (admission !== 'admit' || userOf(context) !== CONTEXT.userId) return [];
      const names = Object.keys(engine.registry.getWithheldExtensionFields(object));
      return fieldGrant === 'all' ? names : names.filter((n) => fieldGrant.includes(n));
    };
    const security = new Proxy(base as Record<string, unknown>, {
      get: (target, key) => (key === 'getMetadataReadableWithheldFields' ? (admission === 'absent' ? undefined : withheldNames) : target[key as string]),
    });
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({ ...(capabilities ? { queryCapabilities: capabilities } : {}) }).init({
      getService: (name: string) => (name === 'data' ? engine : name === 'security' ? security : name === 'protocol' ? pendingSeedProtocol : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    service = registered.analytics as AnalyticsService;
    // The stored datasets, registered while P is off, as a dataset the save
    // door's storage fold accepted then is served.
    engine.registry.disablePackage(P);
    try {
      service.registerDataset(STORED_DURATIONS);
      service.registerDataset(STORED_DURATION_TYPOS);
    } finally {
      engine.registry.enablePackage(P);
    }
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const disable = () => { engine.registry.disablePackage(P); };
  const enable = () => { engine.registry.enablePackage(P); };

  type Read = [read: string, call: (context: ExecutionContext) => Promise<unknown>, envelope: Record<string, unknown>, withheld: string];

  /** Each query over a withheld field, with the field and the request key its refusal names. */
  const withheldReads: Array<[string, (context: ExecutionContext) => Promise<unknown>, { field: string; object: string; param: string }]> = [
    ['dataset dimension', (c) => service.queryDataset(EXPENSES, { measures: ['row_count'], dimensions: ['project'] }, c), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
    ['dataset measure', (c) => service.queryDataset(EXPENSES, { measures: ['hours'] }, c), { field: 'crm_hours', object: EXPENSE, param: 'measures' }],
    ['dataset runtime filter', (c) => service.queryDataset(EXPENSES, { measures: ['row_count'], runtimeFilter: { crm_project: 'apollo' } } as any, c), { field: 'crm_project', object: EXPENSE, param: 'where' }],
    ['relationship-path dimension', (c) => service.queryDataset(TRIPS, { measures: ['row_count'], dimensions: ['project'] }, c), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
    ['cube door, inferred dimension', (c) => service.query({ cube: EXPENSE, measures: [`${EXPENSE}.count`], dimensions: [`${EXPENSE}.crm_project`] }, c), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
    ['cube door, SQL echo', (c) => service.generateSql({ cube: EXPENSE, measures: [`${EXPENSE}.count`], dimensions: [`${EXPENSE}.crm_project`] }, c), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
  ];

  /** The reads through the relationship field P adds, with the envelope each refusal keeps. */
  const withheldHops: Read[] = [
    ['dataset include', (c) => service.queryDataset(FIRST_TRIPS, { measures: ['row_count'], dimensions: ['trip'] }, c), { code: 'DATASET_INVALID', status: 400 }, 'crm_first_trip'],
    ['cube door, relationship hop', (c) => service.query({ cube: EXPENSE, measures: [`${EXPENSE}.count`], dimensions: [`${EXPENSE}.crm_first_trip.title`] }, c), { code: 'INVALID_FIELD', status: 400, field: 'crm_first_trip', object: EXPENSE, param: 'dimensions' }, 'crm_first_trip'],
  ];

  /** Every read the disclosure judges, each with the envelope its refusal keeps whoever asks and the withheld field it is about. */
  const everyRead = (): Read[] => [
    ...withheldReads.map(([read, call, envelope]): Read => [read, call, { code: 'INVALID_FIELD', status: 400, ...envelope }, envelope.field]),
    ...withheldHops,
  ];

  /** Each read's refusal with P off for a caller answered `as`, asked as `context`. */
  async function refusalsWithPOff(as: WithheldAdmission, context: ExecutionContext = CONTEXT): Promise<Record<string, any>> {
    admission = as;
    disable();
    try {
      const answers: Record<string, any> = {};
      for (const [read, call] of everyRead()) answers[read] = await outcome(() => call(context));
      return answers;
    } finally {
      enable();
      admission = 'admit';
    }
  }

  /** The package sentence, and the typo one beside it. */
  const expectPackageSentence = (message: string, read: string) => {
    expect(message, read).toContain(`which package '${P}' adds to object '${EXPENSE}'. That package is disabled`);
    expect(message, read).toContain(`Re-enabling package '${P}' restores it`);
    expect(message, read).not.toMatch(/known fields|check the spelling|remove the|does not (have|exist)/i);
  };
  const expectTypoSentence = (message: string, read: string) => {
    expect(message, read).toMatch(/does not (have|exist)/);
    expect(message, read).not.toContain(P);
    expect(message, read).not.toMatch(/withheld|disabled|re-enabl/i);
  };

  /** `answer`'s envelope keys, the ones `envelope` names. */
  const envelopeOf = (answer: Record<string, unknown>, envelope: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(envelope).map((k) => [k, answer[k]]));

  it('THE PIN: with P off, a caller admitted to the withheld field is refused with the old envelope and a sentence naming the disabled package and the re-enable, with no field list', async () => {
    const answers = await refusalsWithPOff('admit');
    for (const [read, , envelope] of everyRead()) {
      const answer = answers[read];
      expect({ read, ...envelopeOf(answer, envelope) }).toEqual({ read, ...envelope });
      expectPackageSentence(answer.message, read);
    }
  });

  it.each(['refuse', 'undefined', 'throw', 'absent'] as const)(
    'THE REFUSED PIN: with P off, a caller the security service does not admit (%s) keeps the old envelope and the typo sentence, and is not told the package',
    async (as) => {
      const answers = await refusalsWithPOff(as);
      for (const [read, , envelope] of everyRead()) {
        const answer = answers[read];
        expect({ read, ...envelopeOf(answer, envelope) }).toEqual({ read, ...envelope });
        expectTypoSentence(answer.message, read);
      }
    },
  );

  /** The read admission's own answer for a caller not admitted to the object, asked ahead of every field gate. */
  const expectObjectDenied = (answer: any, read: string) => {
    expect({ read, code: answer.code, status: answer.status, object: answer.object, field: answer.field })
      .toEqual({ read, code: 'PERMISSION_DENIED', status: 403, object: EXPENSE, field: undefined });
    expect(answer.message, read).toBe(`[Analytics] Access denied: reading "${EXPENSE}" is not permitted for this user.`);
    expect(answer.rows, read).toBeUndefined();
    expect(answer.sql, read).toBeUndefined();
  };

  it('THE OBJECT PIN: with P off, a caller admitted to the withheld field but not to the object that owns it gets the read admission\'s denial on every read', async () => {
    objectRefused = [EXPENSE];
    try {
      const answers = await refusalsWithPOff('admit');
      for (const [read] of everyRead()) expectObjectDenied(answers[read], read);
    } finally {
      objectRefused = [];
    }
  });

  it('THE DISCLOSURE\'S OBJECT HALF: a withheld field is disclosable only to a caller admitted to the object that owns it', async () => {
    const disclosable = (context: ExecutionContext | undefined) =>
      (service as unknown as {
        withheldFieldDisclosable(d: { object: string; field: string; message: string }, c: ExecutionContext | undefined): Promise<boolean>;
      }).withheldFieldDisclosable({ object: EXPENSE, field: 'crm_project', message: 'told' }, context);
    disable();
    try {
      expect(await disclosable(CONTEXT)).toBe(true);
      objectRefused = [EXPENSE];
      questions.length = 0;
      expect(await disclosable(CONTEXT)).toBe(false);
      expect(questions).toEqual([
        { ask: 'getMetadataReadableWithheldFields', object: EXPENSE, context: CONTEXT },
        { ask: 'canReadObject', object: EXPENSE, context: CONTEXT },
      ]);
      objectRefused = 'throw';
      expect(await disclosable(CONTEXT)).toBe(false);
    } finally {
      objectRefused = [];
      enable();
    }
  });

  it('THE PER-FIELD PIN: with P off, a caller admitted to one withheld field and not another is told the package for the first alone', async () => {
    fieldGrant = ['crm_project'];
    try {
      const answers = await refusalsWithPOff('admit');
      const told = everyRead().filter(([, , , withheld]) => withheld === 'crm_project').map(([read]) => read);
      const notTold = everyRead().filter(([, , , withheld]) => withheld !== 'crm_project').map(([read]) => read);
      expect(told.length > 0 && notTold.length > 0).toBe(true);
      for (const [read, , envelope] of everyRead()) {
        const answer = answers[read];
        expect({ read, ...envelopeOf(answer, envelope) }).toEqual({ read, ...envelope });
        if (told.includes(read)) expectPackageSentence(answer.message, read);
        else expectTypoSentence(answer.message, read);
      }
    } finally {
      fieldGrant = 'all';
    }
  });

  it('THE CONTEXT PIN: with P off, every disclosure question is asked with the context the door was handed, and another caller keeps the typo sentence', async () => {
    questions.length = 0;
    await refusalsWithPOff('admit');
    const asked = questions.filter((q) => q.ask === 'getMetadataReadableWithheldFields');
    expect(asked.length).toBe(everyRead().length);
    for (const q of questions) expect(q.context, `${q.ask}(${q.object})`).toBe(CONTEXT);

    questions.length = 0;
    const answers = await refusalsWithPOff('admit', OTHER);
    for (const q of questions) expect(q.context, `${q.ask}(${q.object})`).toBe(OTHER);
    for (const [read, , envelope] of everyRead()) {
      const answer = answers[read];
      expect({ read, ...envelopeOf(answer, envelope) }).toEqual({ read, ...envelope });
      expectTypoSentence(answer.message, read);
    }
  });

  it('REFUSING CONTROL: with P off, a misspelt field keeps the typo refusal and names no package', async () => {
    disable();
    try {
      const typo = await outcome(() => service.queryDataset(EXPENSES, { measures: ['row_count'], dimensions: ['projcet'] }, CONTEXT));
      expect({ ...typo, message: undefined }).toEqual({ code: 'INVALID_FIELD', status: 400, field: 'crm_projcet', object: EXPENSE, param: 'dimensions', message: undefined });
      expect(typo.message).toContain(`which object '${EXPENSE}' does not have`);
      expect(typo.message).not.toContain(P);
    } finally {
      enable();
    }
  });

  it('CONTROL: with P on, every one of those reads is served', async () => {
    enable();
    for (const [read, call] of everyRead()) {
      const answer = await outcome(() => call(CONTEXT));
      expect(answer.code, `${read}: ${JSON.stringify(answer)}`).toBeUndefined();
      expect(answer.rows ?? answer.sql, read).toBeDefined();
    }
    const grouped = await outcome(() => service.queryDataset(EXPENSES, { measures: ['row_count', 'hours'], dimensions: ['project'] }, CONTEXT));
    expect(grouped.rows).toEqual([{ project: 'apollo', row_count: 1, hours: 3 }]);
  });
  type DurationRead = [read: string, call: (context: ExecutionContext) => Promise<unknown>, field: string];

  /** Each read of a duration measure whose `from` or `to` names a column P adds, on every door, inline and stored. */
  const durationReads: DurationRead[] = [
    ['inline dataset, duration.from', (c) => service.queryDataset(INLINE_DURATIONS, { measures: ['active_hours'], dimensions: ['expense'] }, c), 'crm_started'],
    ['inline dataset, duration.to', (c) => service.queryDataset(INLINE_DURATIONS, { measures: ['until_end_hours'] }, c), 'crm_ended'],
    ['stored dataset, duration.from', (c) => service.queryDataset(STORED_DURATIONS, { measures: ['active_hours'] }, c), 'crm_started'],
    ['stored dataset, query door, duration.from', (c) => service.query({ cube: STORED_DURATIONS.name, measures: ['active_hours'], dimensions: ['expense'] }, c), 'crm_started'],
    ['stored dataset, query door, duration.to', (c) => service.query({ cube: STORED_DURATIONS.name, measures: ['until_end_hours'] }, c), 'crm_ended'],
    ['stored dataset, SQL echo, duration.from', (c) => service.generateSql({ cube: STORED_DURATIONS.name, measures: ['active_hours'] }, c), 'crm_started'],
    ['stored dataset, SQL echo, duration.to', (c) => service.generateSql({ cube: STORED_DURATIONS.name, measures: ['until_end_hours'] }, c), 'crm_ended'],
  ];

  /** Each read of a duration measure whose `from` or `to` no contributor declares. */
  const durationTypoReads: DurationRead[] = [
    ['inline dataset, misspelt duration.from', (c) => service.queryDataset(INLINE_DURATION_TYPOS, { measures: ['typo_from_hours'] }, c), 'crm_strated'],
    ['inline dataset, misspelt duration.to', (c) => service.queryDataset(INLINE_DURATION_TYPOS, { measures: ['typo_to_hours'] }, c), 'crm_endde'],
    ['stored dataset, query door, misspelt duration.from', (c) => service.query({ cube: STORED_DURATION_TYPOS.name, measures: ['typo_from_hours'] }, c), 'crm_strated'],
    ['stored dataset, query door, misspelt duration.to', (c) => service.query({ cube: STORED_DURATION_TYPOS.name, measures: ['typo_to_hours'] }, c), 'crm_endde'],
    ['stored dataset, SQL echo, misspelt duration.from', (c) => service.generateSql({ cube: STORED_DURATION_TYPOS.name, measures: ['typo_from_hours'] }, c), 'crm_strated'],
  ];

  /** Each duration read's answer with P off for a caller answered `as`, asked as `context`. */
  async function durationAnswersWithPOff(reads: DurationRead[], as: WithheldAdmission, context: ExecutionContext): Promise<Record<string, any>> {
    admission = as;
    disable();
    try {
      const answers: Record<string, any> = {};
      for (const [read, call] of reads) answers[read] = await outcome(() => call(context));
      return answers;
    } finally {
      enable();
      admission = 'admit';
    }
  }

  /** The measure envelope a duration column's refusal keeps, with no rows and no statement served. */
  const expectDurationRefusal = (answer: any, read: string, field: string) => {
    expect({ read, code: answer.code, status: answer.status, field: answer.field, object: answer.object, param: answer.param })
      .toEqual({ read, code: 'INVALID_FIELD', status: 400, field, object: EXPENSE, param: 'measures' });
    expect(answer.rows, read).toBeUndefined();
    expect(answer.sql, read).toBeUndefined();
  };

  /** The measures a refusal offers in its `Valid measures:` list. */
  const offeredMeasures = (message: string) => /Valid measures: ([^.]*)\./.exec(message)?.[1]?.split(', ');

  it('THE DURATION PIN: with P off, a duration measure over a column P adds is refused with the measure envelope and no rows, and an admitted caller is told the package', async () => {
    const answers = await durationAnswersWithPOff(durationReads, 'admit', CONTEXT);
    for (const [read, , field] of durationReads) {
      expectDurationRefusal(answers[read], read, field);
      expectPackageSentence(answers[read].message, read);
    }
  });

  it.each(['refuse', 'undefined', 'throw', 'absent'] as const)(
    'THE DURATION REFUSED PIN: with P off, a caller the security service does not admit (%s) gets the measure envelope, no rows and the typo sentence',
    async (as) => {
      const answers = await durationAnswersWithPOff(durationReads, as, CONTEXT);
      for (const [read, , field] of durationReads) {
        expectDurationRefusal(answers[read], read, field);
        expectTypoSentence(answers[read].message, read);
      }
    },
  );

  it('THE DURATION REFUSED PIN: with P off, another caller gets the measure envelope, no rows and the typo sentence, and a caller admitted to the field but not the object gets the read admission\'s denial', async () => {
    const other = await durationAnswersWithPOff(durationReads, 'admit', OTHER);
    objectRefused = [EXPENSE];
    let objectOnly: Record<string, any>;
    try {
      objectOnly = await durationAnswersWithPOff(durationReads, 'admit', CONTEXT);
    } finally {
      objectRefused = [];
    }
    for (const [read, , field] of durationReads) {
      expectDurationRefusal(other[read], `${read} (another caller)`, field);
      expectTypoSentence(other[read].message, `${read} (another caller)`);
      expectObjectDenied(objectOnly[read], `${read} (object refused)`);
    }
  });

  it('THE DURATION TYPO PIN: a misspelt duration.from or duration.to is refused 400 INVALID_FIELD with the typo sentence, with P off and on', async () => {
    const off = await durationAnswersWithPOff(durationTypoReads, 'admit', CONTEXT);
    enable();
    for (const [read, call, field] of durationTypoReads) {
      const on = await outcome(() => call(CONTEXT));
      for (const [label, answer] of [[`${read} (P off)`, off[read]], [`${read} (P on)`, on]] as const) {
        expectDurationRefusal(answer, label, field);
        expect(answer.message, label).toContain(`which object '${EXPENSE}' does not have`);
        expectTypoSentence(answer.message, label);
      }
    }
  });

  it('THE DURATION PREVIEW PIN: a duration measure over drafted seed rows is refused with the measure envelope and no rows with P off, and answers with P on', async () => {
    const preview = { previewDrafts: true };
    const reads: DurationRead[] = [
      ['draft preview, duration.from', (c) => service.queryDataset(INLINE_DURATIONS, { measures: ['active_hours'], dimensions: ['expense'] }, c, preview), 'crm_started'],
      ['draft preview, duration.to', (c) => service.queryDataset(INLINE_DURATIONS, { measures: ['until_end_hours'], dimensions: ['expense'] }, c, preview), 'crm_ended'],
    ];
    const admitted = await durationAnswersWithPOff(reads, 'admit', CONTEXT);
    const refused = await durationAnswersWithPOff(reads, 'refuse', CONTEXT);
    for (const [read, , field] of reads) {
      expectDurationRefusal(admitted[read], read, field);
      expectPackageSentence(admitted[read].message, read);
      expectDurationRefusal(refused[read], read, field);
      expectTypoSentence(refused[read].message, read);
    }
    // CONTROL: the rows are the drafted seed's (`s1`), on either strategy.
    enable();
    const served = await outcome(() => service.queryDataset(INLINE_DURATIONS, { measures: ['active_hours', 'until_end_hours'], dimensions: ['expense'] }, CONTEXT, preview));
    expect(served.rows, JSON.stringify(served)).toEqual([{ expense: 's1', active_hours: 2, until_end_hours: 3 }]);
  });

  it('THE DURATION LIST PIN: with P off, a duration refusal offers the dataset\'s other working duration measures, and none whose column is withheld', async () => {
    const reads: DurationRead[] = [
      ...durationReads,
      ['draft preview, duration.from', (c) => service.queryDataset(INLINE_DURATIONS, { measures: ['active_hours'] }, c, { previewDrafts: true }), 'crm_started'],
    ];
    const answers = await durationAnswersWithPOff(reads, 'refuse', CONTEXT);
    for (const [read, , field] of reads) {
      expectDurationRefusal(answers[read], read, field);
      // `active_hours` and `until_end_hours` both read a column P adds.
      expect(offeredMeasures(answers[read].message), read).toEqual(['lifetime_hours']);
    }
    const typos = await durationAnswersWithPOff(durationTypoReads, 'refuse', CONTEXT);
    for (const [read] of durationTypoReads) expect(offeredMeasures(typos[read].message), read).toEqual(['(none)']);
  });

  it('THE DURATION CONTROL: with P on the duration reads answer as before, and with P off a duration over the object\'s own fields still answers', async () => {
    enable();
    const native = capabilities === undefined;
    for (const [read, call] of durationReads) {
      const answer = await outcome(() => call(CONTEXT));
      if (native) {
        expect(answer.code, `${read}: ${JSON.stringify(answer)}`).toBeUndefined();
        expect(answer.rows ?? answer.sql, read).toBeDefined();
      } else {
        // The ObjectQL strategy computes no duration: its own refusal, naming no field, as without this gate.
        expect({ read, code: answer.code, status: answer.status, field: answer.field }).toEqual({ read, code: 'INVALID_FIELD', status: 400, field: undefined });
        expect(answer.message, read).toContain('is a duration');
      }
    }
    if (native) {
      const served = await outcome(() => service.queryDataset(INLINE_DURATIONS, { measures: ['active_hours', 'until_end_hours'], dimensions: ['expense'] }, CONTEXT));
      expect(served.rows).toEqual([{ expense: 'e1', active_hours: 2, until_end_hours: 3 }]);
    }
    disable();
    try {
      for (const call of [
        (c: ExecutionContext) => service.queryDataset(INLINE_DURATIONS, { measures: ['lifetime_hours'], dimensions: ['expense'] }, c),
        (c: ExecutionContext) => service.query({ cube: STORED_DURATIONS.name, measures: ['lifetime_hours'] }, c),
      ]) {
        const answer = await outcome(() => call(CONTEXT));
        if (native) expect(answer.rows, JSON.stringify(answer)).toEqual([expect.objectContaining({ lifetime_hours: 4 })]);
        else expect({ code: answer.code, field: answer.field, duration: /is a duration/.test(answer.message) }).toEqual({ code: 'INVALID_FIELD', field: undefined, duration: true });
      }
    } finally {
      enable();
    }
  });
});
