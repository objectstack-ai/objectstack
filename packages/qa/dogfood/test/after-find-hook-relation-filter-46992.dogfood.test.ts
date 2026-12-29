// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46992] A report on the lines of an object, filtered by a field of that
 * object, on a running server with 1,001 matching records. An `afterFind` hook on
 * the object whose condition is false on the read of its ids takes nothing from
 * the filter: the answer is the one without the hook. A hook that runs there
 * keeps what it kept before: it narrows what the filter finds, and past 1,000
 * records the filter is refused instead of cut off.
 *
 * SQLite always; PostgreSQL where `OS_TEST_POSTGRES_URL` names a server, in a
 * database of its own. `engine-nested-relation-lowering.test.ts` in
 * `@objectstack/objectql` holds which condition runs on which read.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack, P } from '@objectstack/spec';
import { defineHook, ObjectSchema } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';

import { ownPostgresDatabase, type OwnDatabase } from './live-database.testkit.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const SYS = { context: { isSystem: true } } as const;
const CAP = 1000;

/** `plain` has no hook; each other name is an object with the hook of that name. */
const PARENTS = ['plain', 'never', 'page', 'rule', 'cond_rule'] as const;
type Parent = (typeof PARENTS)[number];

const parentObject = (name: Parent) => ObjectSchema.create({
  name: `afr_${name}`, label: name, sharingModel: 'public_read_write',
  fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
} as never);
const lineObject = (of: Parent) => ObjectSchema.create({
  name: `afr_${of}_line`, label: `Line of ${of}`, sharingModel: 'controlled_by_parent',
  fields: { name: { type: 'text', label: 'Name' }, [of]: { type: 'master_detail', label: of, reference: `afr_${of}`, required: true } },
} as never);

/** The hooks that ran, by name. */
const ran: string[] = [];
/** A read rule kept in a hook: a record whose id ends in `_hidden` is taken out. */
const hideHidden = (name: string) => async (ctx: any) => {
  ran.push(name);
  if (Array.isArray(ctx.result)) ctx.result = ctx.result.filter((r: { id: string }) => !r.id.endsWith('_hidden'));
};
const hookOn = (name: Parent, condition?: unknown) => defineHook({
  name: `afr_${name}_hook`, label: name, object: `afr_${name}`, events: ['afterFind'], ...(condition ? { condition } : {}), handler: hideHidden(name),
} as never);

const app = defineStack({
  manifest: { id: 'com.dogfood.after-find-relation', name: 'afr', namespace: 'afr', version: '1.0.0', type: 'app' },
  objects: PARENTS.flatMap((p) => [parentObject(p), lineObject(p)]),
  hooks: [
    hookOn('never', P`false`),
    // A value filled in for a page that shows it: the read of the ids asks for no such field.
    hookOn('page', P`!has(record.ast.fields) || 'name' in record.ast.fields`),
    hookOn('rule'),
    hookOn('cond_rule', P`has(record.ast.object)`),
  ],
  datasets: PARENTS.map((p) => ({
    name: `afr_by_${p}`, label: p, object: `afr_${p}_line`, include: [p],
    dimensions: [{ name: 'status', label: 'Status', field: `${p}.status`, type: 'string' }],
    measures: [{ name: 'children', label: 'Children', aggregate: 'count' }],
  })),
} as never);

const CELLS = [
  { name: 'sqlite', runs: true, live: false },
  { name: 'postgresql (OS_TEST_POSTGRES_URL)', runs: !!PG_URL, live: true },
];

for (const cell of CELLS) {
  describe.skipIf(!cell.runs)(`[#46992] a filter through an object with an afterFind hook: ${cell.name}`, () => {
    let stack: VerifyStack;
    let database: OwnDatabase | undefined;
    let ql: any;

    beforeAll(async () => {
      if (cell.live) database = await ownPostgresDatabase(PG_URL!, import.meta.url);
      stack = await bootStack(app as never, database ? { databaseDriver: 'postgres' as const, databaseUrl: database.url } : {});
      await stack.signIn();
      ql = await stack.kernel.getServiceAsync('objectql');
      const { id: created_by } = await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, ...SYS });
      const put = async (object: string, rows: Array<Record<string, unknown>>) => {
        for (let i = 0; i < rows.length; i += 500) await ql.insert(object, rows.slice(i, i + 500).map((r) => ({ ...r, created_by })), SYS);
      };
      for (const p of PARENTS) {
        // 1,001 open records and 1,000 closed ones; `few` holds two, one of them hidden by the rule.
        const rows = [
          ...Array.from({ length: CAP + 1 }, (_, i) => ({ id: `${p}_o${i}`, status: 'open' })),
          ...Array.from({ length: CAP }, (_, i) => ({ id: `${p}_c${i}`, status: 'closed' })),
          { id: `${p}_f`, status: 'few' }, { id: `${p}_hidden`, status: 'few' },
        ];
        await put(`afr_${p}`, rows.map((r) => ({ ...r, name: r.id })));
        await put(`afr_${p}_line`, rows.map((r) => ({ name: r.id, [p]: r.id })));
      }
    }, 180_000);

    afterAll(async () => {
      await stack?.stop();
      await database?.drop();
    });

    const report = async (p: Parent, status: string) => {
      ran.length = 0;
      const res = await stack.apiAs(await stack.signIn(), 'POST', '/analytics/dataset/query', {
        datasetName: `afr_by_${p}`, selection: { dimensions: ['status'], measures: ['children'], runtimeFilter: { [`${p}.status`]: status } },
      });
      const body = JSON.parse(await res.text()) as { rows?: unknown; code?: string };
      return res.status === 200 ? body.rows : `${res.status} ${body.code}`;
    };
    const list = async (p: Parent, status: string) => {
      const filter = encodeURIComponent(JSON.stringify({ [p]: { status } }));
      const res = await stack.apiAs(await stack.signIn(), 'GET', `/data/afr_${p}_line?filter=${filter}&limit=1&count=true`);
      const body = (await res.json()) as { total?: number; code?: string; error?: { code?: string } };
      return res.status === 200 ? body.total : `${res.status} ${body.code ?? body.error?.code}`;
    };

    it.each(['plain', 'never', 'page'] as const)('%s: 1,001 open records, in the report and in the list, and the hook did not run', async (p) => {
      expect(await report(p, 'closed')).toEqual([{ status: 'closed', children: CAP }]);
      expect(await report(p, 'open')).toEqual([{ status: 'open', children: CAP + 1 }]);
      expect(await list(p, 'open')).toBe(CAP + 1);
      expect(await report(p, 'few')).toEqual([{ status: 'few', children: 2 }]);
      expect(ran).toEqual([]);
    });

    it.each(['rule', 'cond_rule'] as const)('%s: a hook that runs still narrows, and past 1,000 records the filter is refused', async (p) => {
      expect(await report(p, 'few')).toEqual([{ status: 'few', children: 1 }]);
      expect(ran, 'the read of the ids went through the hook').toContain(p);
      expect(await list(p, 'few')).toBe(1);
      expect(await report(p, 'closed')).toEqual([{ status: 'closed', children: CAP }]);
      expect(await report(p, 'open')).toBe('400 INVALID_FILTER');
      expect(await list(p, 'open')).toBe('400 INVALID_FILTER');
    });

    it('every read verb and planReadScope answer the same on the engine', async () => {
      const context = SYS.context;
      const counts = async (p: Parent, status: string) => {
        const [object, where] = [`afr_${p}_line`, { [p]: { status } }];
        const scope = await ql.planReadScope(object, `afr_${p}`, { where: { status }, context });
        return [
          (await ql.find(object, { where, context })).length,
          await ql.count(object, { where, context }),
          (await ql.aggregate(object, { where, aggregations: [{ function: 'count', alias: 'n' }], context }))[0].n,
          (await ql.find(object, { where: { name: { $in: scope } }, context })).length,
          (await ql.findOne(object, { where, context })) === null ? 0 : 1,
        ].map(Number);
      };
      for (const p of ['plain', 'never', 'page'] as const) expect(await counts(p, 'open'), p).toEqual([CAP + 1, CAP + 1, CAP + 1, CAP + 1, 1]);
      for (const p of ['rule', 'cond_rule'] as const) {
        expect(await counts(p, 'few'), p).toEqual([1, 1, 1, 1, 1]);
        await expect(counts(p, 'open'), p).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
      }
    });
  });
}
