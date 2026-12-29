// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46413] A PROBE, not a test of the product: it lives on the branch
 * `claude/issue-46413-wip` and is not for `main`.
 *
 * `grp.total` sums `customer.total`, which sums `line.amount` where the line's
 * `status` is not `cancelled`. A hook on `doc` moves the lines of the document
 * one by one, each with a value of its own. The probe counts what that costs the
 * customer and the group, counts the statements the database is sent, and takes
 * the time.
 *
 * From the repository root, after `pnpm turbo run build --filter='@objectstack/runtime^...'`:
 *
 *   PROBE=counts pnpm --filter @objectstack/objectql exec vitest run --project local src/hook-batch-roll-up-46413.probe.test.ts
 *
 * `PROBE`: `counts` (default), `today`, `latency`, `time` (many: comma). `OS_TEST_POSTGRES_URL` adds
 * PostgreSQL. `PROBE_DB=sqlite|pg` keeps one database; `PROBE_ABOVE=none|cheap`
 * one of the two sets of hooks above the lines, for `time`. `PROBE_MARK=1` puts a
 * marker statement on each side of a save, to count the same in the server's log.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
// The probe's own reach outside the package: the real driver and the real sandbox.
// @ts-ignore a relative import, so that the package gains no dependency
import { SqlDriver } from '../../drivers/driver-sql/src/index.js';
// @ts-ignore
import { hookBodyRunnerFactory } from '../../runtime/src/sandbox/body-runner.js';
// @ts-ignore
import { QuickJSScriptRunner } from '../../runtime/src/sandbox/quickjs-runner.js';

type Any = any;
const PARTS = (process.env.PROBE ?? 'counts').split(',');
const SIZES = (process.env.PROBE_SIZES ?? '8,50,200').split(',').map(Number);
const [DOC, LINE, CUSTOMER, GRP] = ['p46413_doc', 'p46413_line', 'p46413_customer', 'p46413_grp'];
const TABLES = [DOC, LINE, CUSTOMER, GRP];
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const SYS = { isSystem: true };

const OBJECTS = [
  { name: GRP, fields: { title: { type: 'text' }, total: { type: 'summary', summaryOperations: { object: CUSTOMER, field: 'total', function: 'sum', relationshipField: 'grp' } } } },
  { name: CUSTOMER, fields: { title: { type: 'text' }, grp: { type: 'lookup', reference: GRP }, total: { type: 'summary', summaryOperations: { object: LINE, field: 'amount', function: 'sum', relationshipField: 'customer', filter: { status: { $ne: 'cancelled' } } } } } },
  { name: DOC, fields: { title: { type: 'text' }, status: { type: 'text' } } },
  { name: LINE, fields: { doc: { type: 'lookup', reference: DOC }, customer: { type: 'lookup', reference: CUSTOMER }, amount: { type: 'number' }, status: { type: 'text' }, moved: { type: 'number' } } },
];

/** What the hook of the document does with its lines. Each line gets a value of its own (`moved`). */
const READ = `const status = ctx.result.status === 'cancelled' ? 'cancelled' : 'shipped';
  const lines = await ctx.api.object('${LINE}').find({ where: { doc: ctx.result.id }, orderBy: [{ field: 'id', order: 'asc' }] });`;
const ONE_BY_ONE = `for (let i = 0; i < lines.length; i++) await ctx.api.object('${LINE}').update({ id: lines[i].id, status, moved: i + 1 });`;
const EACH = `await ctx.api.object('${LINE}').updateEach(lines.map((l, i) => ({ where: { id: l.id }, data: { status, moved: i + 1 } })));`;
const HOOKS = {
  loop: `${READ} ${ONE_BY_ONE}`,
  'loop in ctx.api.transaction': `${READ} await ctx.api.transaction(async () => { ${ONE_BY_ONE} });`,
  updateEach: `${READ} ${EACH}`,
  'updateEach in ctx.api.transaction': `${READ} await ctx.api.transaction(async () => { ${EACH} });`,
  'one update by condition (one value for all lines)': `${READ} await ctx.api.object('${LINE}').update({ status, moved: 1 }, { where: { doc: ctx.result.id }, multi: true });`,
  'loop in ctx.ql.deferSummaryRecompute (handler only)': `${READ} await ctx.ql.deferSummaryRecompute(async () => { ${ONE_BY_ONE} });`,
} as const;
type HookText = keyof typeof HOOKS;
/** `body`: an app's hook as it ships, in the sandbox. `handler`: the same text in this process. `code`: `registerHook`, which opens no transaction. */
type HookKind = 'body' | 'handler' | 'code';
/** The cheap hook: compares two numbers it is handed and sends no statement. */
const CHEAP = `const before = Number(ctx.previous?.total ?? 0); const after = Number(ctx.result?.total ?? 0); if (before < 0 && after >= 0) throw new Error('never');`;

type Save = 'plain' | 'readsCurrent' | 'defer';
const SAVES: Record<Save, string> = {
  plain: 'plain update',
  readsCurrent: 'deferSummaryRecompute readsCurrent (POST /batch)',
  defer: 'deferSummaryRecompute',
};
type Loop = 'cancelled' | 'shipped';

const CELLS = [
  { id: 'sqlite', label: 'SQLite', run: true, config: (dir: string) => ({ client: 'better-sqlite3', connection: { filename: path.join(dir, 'probe.db') }, useNullAsDefault: true }) },
  { id: 'pg', label: 'PostgreSQL', run: !!process.env.OS_TEST_POSTGRES_URL, config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL }) },
].filter((cell) => cell.run && (!process.env.PROBE_DB || process.env.PROBE_DB === cell.id));

const AsyncFunction = (async () => {}).constructor as new (arg: string, body: string) => (ctx: Any) => Promise<void>;
const table = (head: string[], rows: unknown[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');
const say = (title: string, text: string) => { process.stdout.write(`\n### ${title}\n${text}\n`); };
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const spread = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return `${median(v).toFixed(1)} (${s[0]!.toFixed(1)} to ${s.at(-1)!.toFixed(1)})`; };

/** What the statements were, by verb and table. */
const verbs = (statements: string[]) => {
  const by = new Map<string, number>();
  for (const sql of statements) {
    const name = TABLES.find((t) => sql.includes(t))?.replace('p46413_', '') ?? '';
    const verb = /^\s*(\w+)/.exec(sql)![1]!.toLowerCase();
    const key = [verb === 'select' && /sum\(/i.test(sql) ? 'sum' : verb, name].filter(Boolean).join(' ');
    by.set(key, (by.get(key) ?? 0) + 1);
  }
  return [...by].map(([k, c]) => `${k} ${c}`).join(', ');
};

for (const cell of CELLS) {
  describe(cell.label, { timeout: 900_000 }, () => {
    let dir: string;
    let driver: Any;
    /** Every statement, as the database client is handed it. */
    let sent: string[] = [];
    /** Statements that began while another was in flight. */
    let beside = 0;
    let delay = 0;

    async function engineWith(kind: HookKind, text: HookText, above: 'none' | 'cheap') {
      const engine: Any = new ObjectQL({ logger: QUIET } as never);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of OBJECTS) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object) } as never, 'com.objectstack.test.p46413');
      const app = 'com.objectstack.test.p46413.hooks';
      const body = (source: string) => ({ body: { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] } });
      const as = (source: string) => (kind === 'body' ? body(source) : { handler: new AsyncFunction('ctx', source) });
      const hooks: Any[] = [];
      if (above === 'cheap') for (const object of [CUSTOMER, GRP]) hooks.push({ name: `${object}_cheap`, object, events: ['afterUpdate'], ...as(CHEAP) });
      if (kind !== 'code') hooks.push({ name: 'p46413_move', object: DOC, events: ['afterUpdate'], ...as(HOOKS[text]) });
      const bound = bindHooksToEngine(engine, hooks as never, { packageId: app, logger: QUIET, bodyRunner: hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'p46413' }) } as never);
      expect(bound.errors).toEqual([]);
      if (kind === 'code') engine.registerHook('afterUpdate', new AsyncFunction('ctx', HOOKS[text]) as never, { object: DOC, packageId: `${app}.code` });

      const cost = { customer: 0, grp: 0 };
      if (above === 'none') {
        engine.registerHook('afterUpdate', async () => { cost.customer += 1; }, { object: CUSTOMER, packageId: `${app}.count` });
        engine.registerHook('afterUpdate', async () => { cost.grp += 1; }, { object: GRP, packageId: `${app}.count` });
      }
      /** Time in the writes of the customer, all that its save sets going above it included. */
      const spent = { parents: 0 };
      const update = engine.update.bind(engine);
      engine.update = async (object: string, ...rest: Any[]) => {
        if (object !== CUSTOMER) return update(object, ...rest);
        const from = performance.now();
        try { return await update(object, ...rest); } finally { spent.parents += performance.now() - from; }
      };

      /** One save of a document of `n` lines, from the same stored state each time. */
      const run = async (n: number, loop: Loop, save: Save) => {
        const id = `d${n}`;
        await driver.knex(LINE).where({ doc: id }).update({ status: 'open', moved: 0 });
        await driver.knex(DOC).where({ id }).update({ status: 'open' });
        await driver.knex(CUSTOMER).where({ id: `c${n}` }).update({ total: 1000 + 10 * n });
        await driver.knex(GRP).where({ id: `g${n}` }).update({ total: 1500 + 10 * n });
        cost.customer = cost.grp = spent.parents = beside = 0;
        sent = [];
        if (process.env.PROBE_MARK) { await driver.knex.raw(`select 'p46413-from ${loop} ${save} ${n}'`); sent = []; }
        const write = (context: Any) => engine.update(DOC, { id, status: loop }, { context });
        const from = performance.now();
        if (save === 'plain') await write(SYS);
        else if (kind === 'code') await engine.deferSummaryRecompute(() => write(SYS), { readsCurrent: save === 'readsCurrent' });
        // As `POST /batch` opens it: the scope inside the transaction of the batch.
        else await engine.transaction((context: Any) => engine.deferSummaryRecompute(() => write(context), { readsCurrent: save === 'readsCurrent' }), SYS);
        const ms = performance.now() - from;
        const statements = sent;
        sent = [];
        if (process.env.PROBE_MARK) await driver.knex.raw(`select 'p46413-to ${loop} ${save} ${n} counted ${statements.length}'`);
        const [customer] = await driver.knex(CUSTOMER).where({ id: `c${n}` });
        const [grp] = await driver.knex(GRP).where({ id: `g${n}` });
        const lines = await driver.knex(LINE).where({ doc: id });
        // The loop ran, and the totals are right.
        expect(lines.filter((l: Any) => l.status === loop && Number(l.moved) > 0)).toHaveLength(n);
        expect([Number(customer.total), Number(grp.total)]).toEqual(loop === 'cancelled' ? [1000, 1500] : [1000 + 10 * n, 1500 + 10 * n]);
        return { ms, statements, beside, parents: spent.parents, ...cost };
      };
      return { engine, run };
    }

    beforeAll(async () => {
      dir = mkdtempSync(path.join(tmpdir(), 'p46413-'));
      driver = new SqlDriver(cell.config(dir) as never);
      const setup: Any = new ObjectQL({ logger: QUIET } as never);
      setup.registerDriver(driver, true);
      await setup.init();
      for (const t of TABLES) await driver.execute(`drop table if exists ${t}`);
      for (const object of OBJECTS) setup.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object) } as never, 'com.objectstack.test.p46413');
      await setup.syncSchemas();
      for (const n of SIZES) {
        await driver.knex(GRP).insert({ id: `g${n}`, title: 'g', total: 1500 + 10 * n });
        await driver.knex(CUSTOMER).insert([{ id: `c${n}`, title: 'c', grp: `g${n}`, total: 1000 + 10 * n }, { id: `c${n}_other`, title: 'other', grp: `g${n}`, total: 500 }]);
        await driver.knex(DOC).insert([{ id: `d${n}`, title: 'd', status: 'open' }, { id: `d${n}_other`, title: 'other', status: 'open' }]);
        const lines = Array.from({ length: n }, (_, i) => ({ id: `l${n}_${String(i).padStart(3, '0')}`, doc: `d${n}`, customer: `c${n}`, amount: 10, status: 'open', moved: 0 }));
        lines.push({ id: `l${n}_x`, doc: `d${n}_other`, customer: `c${n}`, amount: 1000, status: 'open', moved: 0 }, { id: `l${n}_y`, doc: `d${n}_other`, customer: `c${n}_other`, amount: 500, status: 'open', moved: 0 });
        await driver.knex.batchInsert(LINE, lines, 50);
      }
      if (cell.id === 'pg') await driver.execute('analyze');
      // The statements, below knex: the one method each is handed to.
      const client = driver.knex.client;
      const query = client.constructor.prototype._query;
      let flying = 0;
      client.constructor.prototype._query = async function (connection: Any, obj: Any) {
        sent.push(String(obj.sql));
        if (flying > 0) beside += 1;
        flying += 1;
        try {
          if (delay > 0) await new Promise((r) => { setTimeout(r, delay); });
          return await query.call(this, connection, obj);
        } finally { flying -= 1; }
      };
      const v = cell.id === 'pg' ? (await driver.knex.raw('show server_version')).rows[0].server_version : (await driver.knex.raw('select sqlite_version() as v, (select * from pragma_journal_mode) as j')).map((r: Any) => `${r.v}, journal ${r.j}`)[0];
      say(cell.label, `version ${v}, node ${process.version}`);
    });

    afterAll(async () => {
      for (const t of TABLES) await driver.execute(`drop table if exists ${t}`).catch(() => {});
      await driver.disconnect();
      rmSync(dir, { recursive: true, force: true });
    });

    it.runIf(PARTS.includes('counts'))('counts', async () => {
      for (const kind of ['body', 'code'] as HookKind[]) {
        const { run } = await engineWith(kind, 'loop', 'none');
        const rows: unknown[][] = [];
        const detail: string[] = [];
        for (const loop of ['cancelled', 'shipped'] as Loop[]) for (const save of Object.keys(SAVES) as Save[]) {
          await run(SIZES[0]!, loop, save); // What the first run looks up once.
          const at = [] as Awaited<ReturnType<typeof run>>[];
          for (const n of SIZES) at.push(await run(n, loop, save));
          const perLine = SIZES.length > 1 ? (at.at(-1)!.statements.length - at[0]!.statements.length) / (SIZES.at(-1)! - SIZES[0]!) : NaN;
          rows.push([`open to ${loop}`, SAVES[save], ...at.map((r) => `${r.customer} / ${r.grp}`), ...at.map((r) => r.statements.length), perLine.toFixed(2), at.map((r) => r.beside).join('/')]);
          detail.push(`${loop} · ${save} · ${SIZES[0]} lines: ${verbs(at[0]!.statements)}`);
        }
        say(`counts, ${cell.label}, hook as ${kind}`, `${table(['loop', 'save', ...SIZES.map((n) => `customer / grp, ${n}`), ...SIZES.map((n) => `statements, ${n}`), 'per line', 'sent beside another'], rows)}\n${detail.join('\n')}`);
      }
    });

    it.runIf(PARTS.includes('today'))('what a hook can do today', async () => {
      const rows: unknown[][] = [];
      const detail: string[] = [];
      for (const kind of ['body', 'handler', 'code'] as HookKind[]) for (const text of Object.keys(HOOKS) as HookText[]) {
        const { run } = await engineWith(kind, text, 'none');
        for (const loop of ['cancelled', 'shipped'] as Loop[]) {
          try {
            await run(SIZES[0]!, loop, 'plain');
            const at = [] as Awaited<ReturnType<typeof run>>[];
            for (const n of SIZES) at.push(await run(n, loop, 'plain'));
            rows.push([kind, text, `open to ${loop}`, ...at.map((r) => `${r.customer} / ${r.grp}`), ...at.map((r) => r.statements.length)]);
            if (kind === 'body') detail.push(`${text} · ${loop} · ${SIZES[0]} lines: ${verbs(at[0]!.statements)}`);
          } catch (error) {
            rows.push([kind, text, `open to ${loop}`, `refused: ${String((error as Error).message).slice(0, 160).replaceAll('\n', ' ')}`]);
          }
        }
      }
      say(`today, plain update, ${cell.label}`, table(['hook', 'its lines', 'loop', ...SIZES.map((n) => `customer / grp, ${n}`), ...SIZES.map((n) => `statements, ${n}`)], rows) + '\n' + detail.join('\n'));
    });

    it.runIf(PARTS.includes('latency'))('8 lines with 25 ms before each statement', async () => {
      const rows: unknown[][] = [];
      for (const [text, save] of [['loop', 'plain'], ['loop', 'readsCurrent'], ['loop', 'defer'], ['updateEach', 'plain']] as Array<[HookText, Save]>) {
        const { run } = await engineWith('body', text, 'none');
        for (const loop of ['cancelled', 'shipped'] as Loop[]) {
          await run(8, loop, save);
          delay = 25;
          try {
            const at = [await run(8, loop, save), await run(8, loop, save), await run(8, loop, save)];
            rows.push([`open to ${loop}`, `${text}, ${SAVES[save]}`, at[0]!.statements.length, at[0]!.statements.length * 25, spread(at.map((r) => r.ms))]);
          } finally { delay = 0; }
        }
      }
      say(`25 ms before each statement, ${cell.label}, 8 lines`, table(['loop', 'save', 'statements', 'computed ms', 'taken ms'], rows));
    });

    for (const above of (['none', 'cheap'] as const).filter((a) => !process.env.PROBE_ABOVE || process.env.PROBE_ABOVE === a)) {
      it.runIf(PARTS.includes('time'))(`time, ${above}`, async () => {
        const kind = (process.env.PROBE_HOOK ?? 'body') as HookKind;
        const loops = await engineWith(kind, 'loop', above);
        const each = await engineWith(kind, 'updateEach', above);
        const WAYS: Array<[string, (n: number, loop: Loop) => ReturnType<typeof loops.run>]> = [
          ...(Object.keys(SAVES) as Save[]).map((save) => [SAVES[save], (n: number, loop: Loop) => loops.run(n, loop, save)] as [string, Any]),
          ['updateEach in the hook, plain update', (n, loop) => each.run(n, loop, 'plain')],
        ];
        for (let i = 0; i < 25; i++) for (const loop of ['cancelled', 'shipped'] as Loop[]) for (const [, way] of WAYS) await way(8, loop);
        const rows: unknown[][] = [];
        for (const n of SIZES) for (const loop of ['cancelled', 'shipped'] as Loop[]) {
          const taken = new Map<string, Awaited<ReturnType<typeof loops.run>>[]>(WAYS.map(([name]) => [name, []]));
          const rounds = Number(process.env.PROBE_ROUNDS ?? (n > 100 ? 9 : n > 20 ? 15 : 31));
          for (let round = -2; round < rounds; round++) for (const [name, way] of round % 2 ? WAYS : [...WAYS].reverse()) {
            const r = await way(n, loop);
            if (round >= 0) taken.get(name)!.push(r);
          }
          const best = median(taken.get(SAVES.defer)!.map((r) => r.ms));
          for (const [name, all] of taken) {
            const ms = median(all.map((r) => r.ms));
            const parents = median(all.map((r) => r.parents));
            rows.push([n, `open to ${loop}`, name, spread(all.map((r) => r.ms)), parents.toFixed(1), `${((100 * parents) / ms).toFixed(0)} %`, `${(ms - best).toFixed(1)} (${((100 * (ms - best)) / ms).toFixed(0)} %)`]);
          }
        }
        say(`time, ${cell.label}, hook as ${kind}, hooks above: ${above}`, table(['lines', 'loop', 'save', 'ms, median (min to max)', 'in customer + grp writes, ms', 'share', 'over deferSummaryRecompute, ms'], rows));
      });
    }
  });
}
