// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The OBJECT-LEVEL read gate at the analytics door — the layer the raw-SQL path
 * had no way to inherit.
 *
 * `POST /analytics/dataset/query` accepts an INLINE dataset from any
 * authenticated caller. On a SQL driver `NativeSQLStrategy` compiled it and ran
 * it through the driver's raw `execute()`, which no middleware sits in front
 * of, so the request reached the database having passed exactly ONE of the
 * three read layers — the row scope. A caller with NO grant of any kind on an
 * object was answered `200 {"rows":[{"cnt":24}]}` where `GET /data/<object>`
 * answered `403 PERMISSION_DENIED` for the same principal on the same
 * deployment. The memory driver refused the identical request, because there
 * the query falls through to the ObjectQL engine and the engine applies all
 * three layers in one place.
 *
 * ## What these cases are shaped to catch
 *
 * The gate is asked ONCE at the door, ahead of strategy selection, so the two
 * strategies give the SAME verdict by construction rather than by each carrying
 * its own copy of the check — two copies being the arrangement that produced
 * the divergence. Every refusal case below is therefore run through BOTH
 * strategy paths from one table: a fix that only taught `NativeSQLStrategy` to
 * refuse would pass half of them, and a gate that sat inside either strategy
 * would fail the other half.
 *
 * The `admitted` cases are the negative controls, and they are the ones a lazy
 * fix loses: an implementation where the native strategy simply refuses turns
 * every refusal case green while deleting the SQL analytics path.
 */

import { describe, it, expect } from 'vitest';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { AnalyticsQuery, DatasetSelection } from '@objectstack/spec/contracts';
import type { Cube } from '@objectstack/spec/data';
import { AnalyticsService } from '../analytics-service.js';
import { compileDataset } from '../dataset-compiler.js';

/**
 * The smallest dataset query there is — the exact shape the reported probe
 * posted into `body.dataset`: one object, one count measure, no dimensions.
 */
const memberCount = DatasetSchema.parse({
  name: 'probe_member',
  label: 'probe',
  object: 'employer_member',
  dimensions: [],
  measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
});

/** A dataset that JOINS — the caller may read the base object and not the join. */
const memberWithEmployer = DatasetSchema.parse({
  name: 'probe_join',
  label: 'probe join',
  object: 'employer_member',
  include: ['employer'],
  dimensions: [{ name: 'industry', field: 'employer.industry', type: 'string' }],
  measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
});

const CALLER = { userId: 'u_seeker', tenantId: 'org_a' } as ExecutionContext;

/** The two capability postures that select the two strategies. */
const nativeSqlOnly = () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false });
const objectqlOnly = () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false });

const STRATEGY_PATHS = [
  { label: 'NativeSQLStrategy (SQL driver — the reported path)', capabilities: nativeSqlOnly },
  { label: 'ObjectQLStrategy (memory driver — the engine path)', capabilities: objectqlOnly },
] as const;

interface Executions {
  sql: Array<{ sql: string; params: unknown[] }>;
  aggregate: Array<{ object: string }>;
}

function makeService(
  opts: {
    capabilities: () => { nativeSql: boolean; objectqlAggregate: boolean; inMemory: boolean };
    admitObjectRead?: (object: string, context?: ExecutionContext) => boolean | Promise<boolean>;
    getReadScope?: (object: string, context?: ExecutionContext) => Record<string, unknown> | undefined;
    relationshipResolver?: (base: string, rel: string) => string | undefined;
  },
  seen: Executions,
) {
  const compiled = compileDataset(memberCount);
  const compiledJoin = compileDataset(
    memberWithEmployer,
    opts.relationshipResolver ?? (() => 'employer'),
  );
  return new AnalyticsService({
    cubes: [compiled.cube, compiledJoin.cube],
    queryCapabilities: opts.capabilities,
    admitObjectRead: opts.admitObjectRead,
    getReadScope: opts.getReadScope as never,
    executeRawSql: async (_object, sql, params) => {
      seen.sql.push({ sql, params });
      return [{ cnt: 24 }];
    },
    executeAggregate: async (object) => {
      seen.aggregate.push({ object });
      return [{ cnt: 24 }];
    },
  });
}

const emptySeen = (): Executions => ({ sql: [], aggregate: [] });

/** Every way the reported request can arrive at this service. */
const DOORS = [
  {
    label: 'queryDataset (the inline body.dataset slot)',
    run: (svc: AnalyticsService) => svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER),
  },
  {
    label: 'query (the direct /analytics/query door)',
    run: (svc: AnalyticsService) => svc.query({ cube: 'probe_member', measures: ['cnt'] }, CALLER),
  },
  {
    label: 'generateSql (the /analytics/sql echo door)',
    run: (svc: AnalyticsService) => svc.generateSql({ cube: 'probe_member', measures: ['cnt'] }, CALLER),
  },
] as const;

describe('analytics — object-level read admission at the door', () => {
  describe.each(STRATEGY_PATHS)('$label', ({ capabilities }) => {
    it.each(DOORS)(
      'refuses PERMISSION_DENIED / 403 when the caller holds no read grant — $label',
      async ({ run }) => {
        const seen = emptySeen();
        const svc = makeService({ capabilities, admitObjectRead: () => false }, seen);

        await expect(run(svc)).rejects.toMatchObject({
          code: 'PERMISSION_DENIED',
          status: 403,
        });

        // The refusal is an ADMISSION verdict: nothing was compiled, nothing
        // ran. A gate that refused only after executing would still have
        // disclosed the number through timing and through the driver's logs.
        expect(seen.sql).toEqual([]);
        expect(seen.aggregate).toEqual([]);
      },
    );

    it('names the object it refused, and nothing else about the caller\'s grants', async () => {
      const svc = makeService({ capabilities, admitObjectRead: () => false }, emptySeen());
      await expect(
        svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER),
      ).rejects.toThrow(/employer_member/);
    });

    // [#25561] A provider that THROWS reached no verdict. It still refuses —
    // fail-closed, nothing runs — but it does not answer as a denial: the
    // denial above and this fault were byte-identical on the wire, so a caller
    // could not tell "you may not read this" from "the server could not decide".
    it.each(DOORS)(
      'fails CLOSED when the admission provider throws, answering SERVICE_UNAVAILABLE / 503 — $label',
      async ({ run }) => {
        const seen = emptySeen();
        const svc = makeService(
          {
            capabilities,
            admitObjectRead: () => {
              throw new Error('permission-set resolution exploded');
            },
          },
          seen,
        );

        const refusal = await run(svc).then(
          () => undefined,
          (e: unknown) => e as Error & { code?: string; status?: number; object?: string },
        );
        expect(refusal).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, object: 'employer_member' });
        expect(refusal?.code).not.toBe('PERMISSION_DENIED');
        // The no-oracle rule holds for the fault too: the object, and not the
        // cause, which stays in the server log.
        expect(refusal?.message).toContain('employer_member');
        expect(refusal?.message).not.toContain('exploded');
        expect(seen.sql).toEqual([]);
        expect(seen.aggregate).toEqual([]);
      },
    );

    it('refuses when the caller may read the BASE object but not a JOINED one', async () => {
      const seen = emptySeen();
      const svc = makeService(
        {
          capabilities,
          admitObjectRead: (object) => object === 'employer_member',
        },
        seen,
      );

      await expect(
        svc.queryDataset(memberWithEmployer, { dimensions: ['industry'], measures: ['cnt'] }, CALLER),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(seen.sql).toEqual([]);
      expect(seen.aggregate).toEqual([]);
    });

    // ── The negative controls ────────────────────────────────────────────────
    // An implementation where the native strategy simply refuses makes every
    // case above green while deleting the SQL analytics path. These are what
    // separate a fix from that.
    it('ADMITS a granted caller and serves the number unchanged', async () => {
      const seen = emptySeen();
      const svc = makeService({ capabilities, admitObjectRead: () => true }, seen);

      const result = await svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER);
      expect(result.rows).toEqual([{ cnt: 24 }]);
      expect(seen.sql.length + seen.aggregate.length).toBe(1);
    });

    it('leaves behaviour unchanged when NO admission provider is wired', async () => {
      const seen = emptySeen();
      const svc = makeService({ capabilities }, seen);

      const result = await svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER);
      expect(result.rows).toEqual([{ cnt: 24 }]);
      expect(seen.sql.length + seen.aggregate.length).toBe(1);
    });
  });

  it('the two strategies reach the SAME verdict for the same caller and object', async () => {
    // The acceptance condition, asserted as an EQUIVALENCE rather than as two
    // independent per-strategy expectations: whatever one path answers, the
    // other must answer too. Written this way so a future divergence fails here
    // even if someone updates one of the per-path cases above.
    const verdicts = await Promise.all(
      STRATEGY_PATHS.map(async ({ capabilities }) => {
        const svc = makeService({ capabilities, admitObjectRead: () => false }, emptySeen());
        try {
          await svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER);
          return 'admitted';
        } catch (e) {
          const err = e as { code?: string; status?: number };
          return `${err.status}:${err.code}`;
        }
      }),
    );
    expect(verdicts[0]).toBe('403:PERMISSION_DENIED');
    expect(new Set(verdicts).size).toBe(1);
  });

  it('the admitted path stays identical across both strategies (the number does not move)', async () => {
    const results = await Promise.all(
      STRATEGY_PATHS.map(async ({ capabilities }) => {
        const svc = makeService({ capabilities, admitObjectRead: () => true }, emptySeen());
        const r = await svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER);
        return r.rows;
      }),
    );
    expect(results[0]).toEqual([{ cnt: 24 }]);
    expect(results[1]).toEqual(results[0]);
  });
});

describe('analytics — the tenant wall reaches the inline dataset on the raw-SQL path', () => {
  /**
   * The WALLED-posture leg, measured rather than inferred.
   *
   * `{ organization_id: 'org_a' }` is not a predicate invented here: it is
   * exactly what `tenantLayer0FilterOf` projects for the `isolated` wall's
   * `{ kind: 'organization' }` verdict, and exactly what plugin-security's own
   * `getReadFilter` returns for a member under a walled posture (pinned there
   * by `tenant-layer0-verdict-on-operation.test.ts`:
   * `getReadFilter('crm_task', MEMBER_CTX)` → `{ organization_id: 'org-1' }`).
   * This is the CONSUMER half of that chain: the wall's own predicate has to
   * survive into the statement the raw-SQL path compiles, or a cross-
   * organization inline dataset counts another tenant's rows.
   */
  const walledScope = (_object: string, context?: ExecutionContext) =>
    context?.tenantId ? { organization_id: context.tenantId } : undefined;

  it('compiles the wall predicate into the statement, bound to the caller organization', async () => {
    const seen = emptySeen();
    const svc = makeService(
      { capabilities: nativeSqlOnly, admitObjectRead: () => true, getReadScope: walledScope },
      seen,
    );

    await svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER);

    expect(seen.sql).toHaveLength(1);
    expect(seen.sql[0].sql).toMatch(/organization_id/);
    expect(seen.sql[0].params).toContain('org_a');
  });

  it('walls EVERY object the statement reads, joined ones included', async () => {
    const seen = emptySeen();
    const svc = makeService(
      { capabilities: nativeSqlOnly, admitObjectRead: () => true, getReadScope: walledScope },
      seen,
    );

    await svc.queryDataset(
      memberWithEmployer,
      { dimensions: ['industry'], measures: ['cnt'] },
      CALLER,
    );

    expect(seen.sql).toHaveLength(1);
    // Two objects are read (base + join), so the wall appears twice — a single
    // occurrence would mean the joined table is unwalled and a cross-org row
    // can reach the GROUP BY through it.
    const occurrences = seen.sql[0].sql.match(/organization_id/g) ?? [];
    expect(occurrences.length).toBeGreaterThanOrEqual(2);
    expect(seen.sql[0].params.filter((p) => p === 'org_a').length).toBeGreaterThanOrEqual(2);
  });

  it('the admission gate and the wall are INDEPENDENT — an admitted caller is still walled', async () => {
    // The two layers must not collapse into one another: `admitObjectRead`
    // answering `true` says the caller may read the OBJECT, never that they may
    // read every organization's rows.
    const seen = emptySeen();
    const svc = makeService(
      { capabilities: nativeSqlOnly, admitObjectRead: () => true, getReadScope: walledScope },
      seen,
    );
    await svc.queryDataset(memberCount, { measures: ['cnt'] }, CALLER);
    expect(seen.sql[0].params).toContain('org_a');
  });
});

describe('analytics — the read admission is asked before any answer about an object\'s fields', () => {
  /** What each object declares. `ledger` is the base object, `vault` the one its lookup points to. */
  const DECLARED: Record<string, Record<string, { type: string; reference?: string }>> = {
    ledger: {
      title: { type: 'text' }, amount: { type: 'number' }, booked_at: { type: 'datetime' },
      payload: { type: 'json' }, total: { type: 'formula' }, vault: { type: 'lookup', reference: 'vault' },
    },
    vault: {
      label: { type: 'text' }, contents: { type: 'json' }, opened_at: { type: 'datetime' },
      code: { type: 'password' },
    },
  };
  const TARGETS: Record<string, string> = { 'ledger.vault': 'vault' };

  type Admit = (object: string) => boolean | Promise<boolean>;
  const refusing = (...objects: string[]): Admit => (object) => !objects.includes(object);

  function service(
    capabilities: () => { nativeSql: boolean; objectqlAggregate: boolean; inMemory: boolean },
    admitObjectRead: Admit,
    cubes: Cube[] = [],
  ) {
    const seen = { ran: 0, seeds: 0, asked: [] as string[] };
    const svc = new AnalyticsService({
      cubes,
      queryCapabilities: capabilities,
      admitObjectRead: (object) => {
        seen.asked.push(object);
        return admitObjectRead(object);
      },
      getObjectDeclaration: (name) => (DECLARED[name] ? { name, fields: DECLARED[name] } : undefined),
      isRegisteredObject: (name) => name in DECLARED,
      getObjectFieldNames: (name) => (DECLARED[name] ? Object.keys(DECLARED[name]) : undefined),
      sourceFieldMeta: (object, field) => DECLARED[object]?.[field],
      relationshipResolver: (object, field) => TARGETS[`${object}.${field}`],
      draftRowsResolver: async () => {
        seen.seeds++;
        return [{ title: 'a', amount: 1 }];
      },
      executeRawSql: async () => { seen.ran++; return [{ count: 1 }]; },
      executeAggregate: async () => { seen.ran++; return [{ count: 1 }]; },
    });
    return { svc, seen };
  }

  type Refusal = Error & { code?: string; status?: number; object?: string };
  const refusalOf = (run: Promise<unknown>): Promise<Refusal | undefined> =>
    run.then(() => undefined, (e: unknown) => e as Refusal);

  /** The one denial, whatever the request asked: the object, and none of its fields. */
  const expectDenied = (refusal: Refusal | undefined, object: string, seen: { ran: number }) => {
    expect(refusal).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, object });
    expect(refusal!.message).toBe(
      `[Analytics] Access denied: reading "${object}" is not permitted for this user.`,
    );
    expect(refusal).not.toHaveProperty('field');
    expect(seen.ran).toBe(0);
  };

  /** One request per way a member of the base object can be wrong. */
  const BASE_MEMBERS: ReadonlyArray<[string, Omit<AnalyticsQuery, 'cube'>]> = [
    ['a dimension of an unknown field', { measures: ['count'], dimensions: ['nope'] }],
    ['a measure of an unknown field', { measures: ['nope_sum'] }],
    ['a filter on an unknown field', { measures: ['count'], where: { nope: 'x' } }],
    ['a time dimension of an unknown field', { measures: ['count'], timeDimensions: [{ dimension: 'nope', granularity: 'month' }] }],
    ['a dimension of a structured-JSON field', { measures: ['count'], dimensions: ['payload'] }],
    ['a measure its field type refuses', { measures: ['title_sum'] }],
    ['a relationship hop of an unknown field', { measures: ['count'], dimensions: ['nope.label'] }],
    ['a member that is no column reference', { measures: ['count'], dimensions: ['amount + 1'] }],
  ];

  /** …and per way a member read through a relationship can be. */
  const RELATED_MEMBERS: ReadonlyArray<[string, Omit<AnalyticsQuery, 'cube'>]> = [
    ['a dimension of an unknown column', { measures: ['count'], dimensions: ['vault.nope'] }],
    ['a dimension of a structured-JSON column', { measures: ['count'], dimensions: ['vault.contents'] }],
    ['a filter on an unknown column', { measures: ['count'], where: { 'vault.nope': 'x' } }],
    ['a further hop of an unknown field', { measures: ['count'], dimensions: ['vault.nope.label'] }],
    ['a related column beside an unknown base field', { measures: ['nope_sum'], dimensions: ['vault.label'] }],
  ];

  const CUBE_DOORS = [
    { door: 'query', run: (svc: AnalyticsService, q: AnalyticsQuery) => svc.query(q, CALLER) },
    { door: 'generateSql', run: (svc: AnalyticsService, q: AnalyticsQuery) => svc.generateSql(q, CALLER) },
  ] as const;

  const ledgerDataset = (over: Record<string, unknown> = {}) => DatasetSchema.parse({
    name: 'ledger_probe',
    label: 'Ledger probe',
    object: 'ledger',
    dimensions: [{ name: 'by', field: 'title', type: 'string' }],
    measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
    ...over,
  });
  const byTitle: DatasetSelection = { dimensions: ['by'], measures: ['cnt'] };
  const sumOf = (field: string) => ({ measures: [{ name: 'cnt', label: 'Sum', aggregate: 'sum', field }] });
  const dimensionOf = (field: string) => ({ dimensions: [{ name: 'by', field, type: 'string' }] });

  /** Every way a dataset over the base object can be wrong, at compile time or at query time. */
  const BASE_DATASETS: ReadonlyArray<[string, Record<string, unknown>, DatasetSelection]> = [
    ['a dimension of an unknown field', dimensionOf('nope'), byTitle],
    ['a measure of an unknown field', sumOf('nope'), byTitle],
    ['a measure its field type refuses', sumOf('title'), byTitle],
    ['a dimension of a computed field', dimensionOf('total'), byTitle],
    ['a dimension of a structured-JSON field', dimensionOf('payload'), byTitle],
    ['an include of an unknown relationship', { include: ['nope'] }, byTitle],
    ['a runtime filter on an unknown field', {}, { ...byTitle, runtimeFilter: { nope: 'x' } }],
    ['a member the dataset does not declare', {}, { ...byTitle, dimensions: ['nope'] }],
  ];

  /** Every way a selection's own filter can reach the related object, which the dataset does not include. */
  const RELATED_FILTERS: ReadonlyArray<[string, Record<string, unknown>]> = [
    ['a comparison with a credential column', { title: { $ne: { $field: 'vault.code' } } }],
    ['a comparison with an unknown column', { title: { $ne: { $field: 'vault.nope' } } }],
    ['a comparison with a plain column', { title: { $ne: { $field: 'vault.label' } } }],
    ['a credential column', { 'vault.code': 'x' }],
    ['an unknown column', { 'vault.nope': 'x' }],
    ['a structured-JSON column', { 'vault.contents': 'x' }],
    ['a nested relation over a credential column', { vault: { code: 'x' } }],
    ['a nested relation over an unknown column', { vault: { nope: 'x' } }],
    ['a related column beside an unknown base field', { nope: 'x', 'vault.label': 'x' }],
  ];

  /** An authored cube whose declared join no request below has to use. */
  const LEDGER_CUBE = {
    name: 'ledger_cube',
    title: 'Ledger',
    sql: 'ledger',
    joins: { vault: { name: 'vault', relationship: 'many_to_one', sql: '${ledger}.vault = ${vault}.id' } },
    measures: { count: { name: 'count', label: 'Count', type: 'count', sql: '*' } },
    dimensions: { title: { name: 'title', label: 'Title', type: 'string', sql: 'title' } },
    public: true,
  } as unknown as Cube;

  describe.each(STRATEGY_PATHS)('$label', ({ capabilities }) => {
    describe.each(CUBE_DOORS)('$door', ({ run }) => {
      it.each([
        ['the base object alone', { measures: ['count'], dimensions: ['title'] }, ['ledger']],
        ['a related object too', { measures: ['count'], dimensions: ['vault.label'] }, ['ledger', 'vault']],
      ] as Array<[string, Omit<AnalyticsQuery, 'cube'>, string[]]>)('asks once about each object — %s', async (_label, q, objects) => {
        const { svc, seen } = service(capabilities, () => true);
        expect(await refusalOf(run(svc, { cube: 'ledger', ...q }))).toBeUndefined();
        expect([...seen.asked].sort()).toEqual(objects);
      });

      it.each([
        ['members of the base object', { measures: ['count'], dimensions: ['title'] }],
        ['an unknown field', { measures: ['count'], dimensions: ['nope'] }],
      ] as Array<[string, Omit<AnalyticsQuery, 'cube'>]>)('refuses a caller with no read of an authored cube\'s declared join — %s', async (_label, q) => {
        const { svc, seen } = service(capabilities, refusing('vault'), [LEDGER_CUBE]);
        expectDenied(await refusalOf(run(svc, { cube: 'ledger_cube', ...q })), 'vault', seen);
        expect(seen.asked).toEqual(['ledger', 'vault']);
      });

      it.each(BASE_MEMBERS)('refuses a caller with no read of the object, whatever it names — %s', async (_label, q) => {
        const { svc, seen } = service(capabilities, refusing('ledger'));
        expectDenied(await refusalOf(run(svc, { cube: 'ledger', ...q })), 'ledger', seen);
      });

      it.each(RELATED_MEMBERS)('refuses a caller with no read of the related object — %s', async (_label, q) => {
        const { svc, seen } = service(capabilities, refusing('vault'));
        expectDenied(await refusalOf(run(svc, { cube: 'ledger', ...q })), 'vault', seen);
      });

      it.each(BASE_MEMBERS)('answers SERVICE_UNAVAILABLE / 503 when the admission cannot be decided — %s', async (_label, q) => {
        const { svc, seen } = service(capabilities, () => { throw new Error('exploded'); });
        expect(await refusalOf(run(svc, { cube: 'ledger', ...q })))
          .toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, object: 'ledger' });
        expect(seen.ran).toBe(0);
      });

      it('keeps the answer that lists the fields for a caller who may read the object', async () => {
        const { svc } = service(capabilities, () => true);
        const wrong: ReadonlyArray<[string, Omit<AnalyticsQuery, 'cube'>]> = [
          ['dimensions', { measures: ['count'], dimensions: ['nope'] }],
          ['measures', { measures: ['nope_sum'] }],
          ['where', { measures: ['count'], where: { nope: 'x' } }],
          ['timeDimensions', { measures: ['count'], timeDimensions: [{ dimension: 'nope', granularity: 'month' }] }],
        ];
        for (const [param, q] of wrong) {
          const refusal = await refusalOf(run(svc, { cube: 'ledger', ...q }));
          expect(refusal).toMatchObject({ code: 'INVALID_FIELD', status: 400, object: 'ledger', field: 'nope', param });
          expect(refusal!.message).toContain(`known fields: ${Object.keys(DECLARED.ledger).sort().join(', ')}`);
        }
      });

      it('answers a name that is no object the same way for every caller', async () => {
        for (const admit of [() => true, () => false]) {
          const { svc } = service(capabilities, admit);
          expect(await refusalOf(run(svc, { cube: 'no_such_object', measures: ['count'] })))
            .toMatchObject({ code: 'CUBE_NOT_FOUND', status: 404 });
        }
      });
    });

    describe.each([{ previewDrafts: false }, { previewDrafts: true }])('queryDataset, previewDrafts $previewDrafts', (options) => {
      it.each(BASE_DATASETS)('refuses a caller with no read of the object, whatever it names — %s', async (_label, over, selection) => {
        const { svc, seen } = service(capabilities, refusing('ledger'));
        expectDenied(await refusalOf(svc.queryDataset(ledgerDataset(over), selection, CALLER, options)), 'ledger', seen);
        expect(seen.seeds).toBe(0);
      });

      it.each([
        ['an include past the related object', { include: ['vault.nope'] }, byTitle],
        ['a dimension of an unknown related column', { include: ['vault'], ...dimensionOf('vault.nope') }, byTitle],
        ['an include beside a measure its field type refuses', { include: ['vault'], ...sumOf('title') }, byTitle],
      ] as ReadonlyArray<[string, Record<string, unknown>, DatasetSelection]>)(
        'refuses a caller with no read of an included object — %s',
        async (_label, over, selection) => {
          const { svc, seen } = service(capabilities, refusing('vault'));
          expectDenied(await refusalOf(svc.queryDataset(ledgerDataset(over), selection, CALLER, options)), 'vault', seen);
          expect(seen.seeds).toBe(0);
        },
      );

      it.each(RELATED_FILTERS)('refuses a caller with no read of the related object a runtime filter reaches — %s', async (_label, runtimeFilter) => {
        const { svc, seen } = service(capabilities, refusing('vault'));
        const selection = { ...byTitle, runtimeFilter } as DatasetSelection;
        expectDenied(await refusalOf(svc.queryDataset(ledgerDataset(), selection, CALLER, options)), 'vault', seen);
      });

      it('keeps the answers that name the fields for a caller who may read the object', async () => {
        const { svc } = service(capabilities, () => true);
        const unknown = await refusalOf(svc.queryDataset(ledgerDataset(dimensionOf('nope')), byTitle, CALLER, options));
        expect(unknown).toMatchObject({ code: 'INVALID_FIELD', status: 400, object: 'ledger', field: 'nope' });
        expect(unknown!.message).toContain('known fields: ');
        const typed = await refusalOf(svc.queryDataset(ledgerDataset(sumOf('title')), byTitle, CALLER, options));
        expect(typed).toMatchObject({ code: 'DATASET_INVALID', status: 400 });
        const hop = await refusalOf(svc.queryDataset(ledgerDataset({ include: ['nope'] }), byTitle, CALLER, options));
        expect(hop).toMatchObject({ code: 'DATASET_INVALID', status: 400 });
      });
    });
  });
});
