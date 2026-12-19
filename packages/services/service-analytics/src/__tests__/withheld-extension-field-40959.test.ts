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
 * security service admits to that withheld field
 * (`getMetadataReadableWithheldFields`, the gate the object schema's
 * `_withheldFields` entries pass); every other caller keeps the typo
 * sentence. Pinned here, on a REAL `ObjectQL` engine over a real `SqlDriver`
 * (SQLite) with a real `SchemaRegistry` package disable, through
 * `AnalyticsServicePlugin`'s own wiring, both strategies:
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
 *   - REFUSING CONTROL: with P off, a misspelt field keeps the typo sentence
 *     and names no package, for an admitted caller too;
 *   - CONTROL: with P on, every one of those queries is served.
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

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
    engine = new ObjectQL({ logger: quiet } as any);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registerApp({
      id: Q, name: 'expenses', version: '1.0.0', namespace: 'crm', type: 'app',
      objects: [
        { name: EXPENSE, label: 'Expense', fields: { name: { name: 'name', label: 'Name', type: 'text' }, amount: { name: 'amount', label: 'Amount', type: 'number' } } },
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
        },
      }],
    } as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    await engine.insert(TRIP, { id: 't0', title: 't0' } as any);
    await engine.insert(EXPENSE, { id: 'e1', name: 'e1', amount: 10, crm_project: 'apollo', crm_hours: 3, crm_first_trip: 't0' } as any);
    await engine.insert(TRIP, { id: 't1', title: 't1', expense: 'e1' } as any);

    // Every caller may read every served field: the refusal below is the
    // package's, not a permission's.
    const fieldsOf = async (object: string) => Object.keys(engine.registry.getObject(object)?.fields ?? {});
    const base = { canReadObject: async () => true, getReadableFields: fieldsOf, getQueryableFields: fieldsOf, getReadFilter: async () => undefined };
    // The withheld-field disclosure answer, per `admission`: every withheld
    // name of the object, none, `undefined`, a throw, or no member at all.
    const withheldNames = async (object: string) => {
      if (admission === 'throw') throw new Error('security service unavailable');
      if (admission === 'undefined') return undefined;
      return admission === 'admit' ? Object.keys(engine.registry.getWithheldExtensionFields(object)) : [];
    };
    const security = new Proxy(base as Record<string, unknown>, {
      get: (target, key) => (key === 'getMetadataReadableWithheldFields' ? (admission === 'absent' ? undefined : withheldNames) : target[key as string]),
    });
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({ ...(capabilities ? { queryCapabilities: capabilities } : {}) }).init({
      getService: (name: string) => (name === 'data' ? engine : name === 'security' ? security : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const disable = () => { engine.registry.disablePackage(P); };
  const enable = () => { engine.registry.enablePackage(P); };

  /** Each query over a withheld field, with the field and the request key its refusal names. */
  const withheldReads: Array<[string, () => Promise<unknown>, { field: string; object: string; param: string }]> = [
    ['dataset dimension', () => service.queryDataset(EXPENSES, { measures: ['row_count'], dimensions: ['project'] }, CONTEXT), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
    ['dataset measure', () => service.queryDataset(EXPENSES, { measures: ['hours'] }, CONTEXT), { field: 'crm_hours', object: EXPENSE, param: 'measures' }],
    ['dataset runtime filter', () => service.queryDataset(EXPENSES, { measures: ['row_count'], runtimeFilter: { crm_project: 'apollo' } } as any, CONTEXT), { field: 'crm_project', object: EXPENSE, param: 'where' }],
    ['relationship-path dimension', () => service.queryDataset(TRIPS, { measures: ['row_count'], dimensions: ['project'] }, CONTEXT), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
    ['cube door, inferred dimension', () => service.query({ cube: EXPENSE, measures: [`${EXPENSE}.count`], dimensions: [`${EXPENSE}.crm_project`] }, CONTEXT), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
    ['cube door, SQL echo', () => service.generateSql({ cube: EXPENSE, measures: [`${EXPENSE}.count`], dimensions: [`${EXPENSE}.crm_project`] }, CONTEXT), { field: 'crm_project', object: EXPENSE, param: 'dimensions' }],
  ];

  /** The reads through the relationship field P adds, with the envelope each refusal keeps. */
  const withheldHops: Array<[string, () => Promise<unknown>, Record<string, unknown>]> = [
    ['dataset include', () => service.queryDataset(FIRST_TRIPS, { measures: ['row_count'], dimensions: ['trip'] }, CONTEXT), { code: 'DATASET_INVALID', status: 400 }],
    ['cube door, relationship hop', () => service.query({ cube: EXPENSE, measures: [`${EXPENSE}.count`], dimensions: [`${EXPENSE}.crm_first_trip.title`] }, CONTEXT), { code: 'INVALID_FIELD', status: 400, field: 'crm_first_trip', object: EXPENSE, param: 'dimensions' }],
  ];

  /** Every read the disclosure judges, each with the envelope its refusal keeps whoever asks. */
  const everyRead = (): Array<[string, () => Promise<unknown>, Record<string, unknown>]> => [
    ...withheldReads.map(([read, call, envelope]) => [read, call, { code: 'INVALID_FIELD', status: 400, ...envelope }] as [string, () => Promise<unknown>, Record<string, unknown>]),
    ...withheldHops,
  ];

  /** Each read's refusal with P off for a caller answered `as`. */
  async function refusalsWithPOff(as: WithheldAdmission): Promise<Record<string, any>> {
    admission = as;
    disable();
    try {
      const answers: Record<string, any> = {};
      for (const [read, call] of everyRead()) answers[read] = await outcome(call);
      return answers;
    } finally {
      enable();
      admission = 'admit';
    }
  }

  /** `answer`'s envelope keys, the ones `envelope` names. */
  const envelopeOf = (answer: Record<string, unknown>, envelope: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(envelope).map((k) => [k, answer[k]]));

  it('THE PIN: with P off, a caller admitted to the withheld field is refused with the old envelope and a sentence naming the disabled package and the re-enable, with no field list', async () => {
    const answers = await refusalsWithPOff('admit');
    for (const [read, , envelope] of everyRead()) {
      const answer = answers[read];
      expect({ read, ...envelopeOf(answer, envelope) }).toEqual({ read, ...envelope });
      expect(answer.message, read).toContain(`which package '${P}' adds to object '${EXPENSE}'. That package is disabled`);
      expect(answer.message, read).toContain(`Re-enabling package '${P}' restores it`);
      expect(answer.message, read).not.toMatch(/known fields|check the spelling|remove the|does not (have|exist)/i);
    }
  });

  it.each(['refuse', 'undefined', 'throw', 'absent'] as const)(
    'THE REFUSED PIN: with P off, a caller the security service does not admit (%s) keeps the old envelope and the typo sentence, and is not told the package',
    async (as) => {
      const answers = await refusalsWithPOff(as);
      for (const [read, , envelope] of everyRead()) {
        const answer = answers[read];
        expect({ read, ...envelopeOf(answer, envelope) }).toEqual({ read, ...envelope });
        expect(answer.message, read).toMatch(/does not (have|exist)/);
        expect(answer.message, read).not.toContain(P);
        expect(answer.message, read).not.toMatch(/withheld|disabled|re-enabl/i);
      }
    },
  );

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
      const answer = await outcome(call);
      expect(answer.code, `${read}: ${JSON.stringify(answer)}`).toBeUndefined();
      expect(answer.rows ?? answer.sql, read).toBeDefined();
    }
    const grouped = await outcome(() => service.queryDataset(EXPENSES, { measures: ['row_count', 'hours'], dimensions: ['project'] }, CONTEXT));
    expect(grouped.rows).toEqual([{ project: 'apollo', row_count: 1, hours: 3 }]);
  });
});
