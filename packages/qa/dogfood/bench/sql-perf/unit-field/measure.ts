// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-unit leg's measuring half, a plugin of `./objectstack.config.ts`: it
 * runs inside the server `os dev` starts, so every write meets the hooks a default
 * stack binds. `../unit-field.mjs` starts the server and prints what this writes to
 * `$OS_TEST_BENCH_OUT`.
 *
 * The hooks are the plugin's own (`record-unit-hooks.ts`), which the server does not bind
 * by itself. Each part names its updates: `moved` to another business unit, `sent again`
 * with the unit they have, as a client that sends the whole record does, or `left alone`,
 * where the data does not carry the field. It takes them on two objects alike, `benchuf_case`
 * with no sharing rule and `benchuf_ruled` with one that takes the unit from the record. The variants, in turn on
 * the same rows:
 *
 *   off    no rule of this kind is served and none of the hooks is bound, as before them
 *   on     such rules are served and the hooks are bound
 *
 * With `OS_TEST_BENCH_RULE=names-its-unit` the rule names the unit itself, as today's rules
 * do, to compare the two.
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { bindRecordUnitHooks } from '../../../../../plugins/plugin-sharing/src/record-unit-hooks.js';

type Any = any;
type Variant = 'off' | 'on';
type Kind = 'moved' | 'sent again' | 'left alone';

const CASE = 'benchuf_case';
const RULED = 'benchuf_ruled';
const PLAIN = 'benchuf_plain';
const RULE = 'srule_benchuf';
const UNITS = ['bu_benchuf_east', 'bu_benchuf_south'];
const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const ROWS = 4000;
const at = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
const stats = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, p50: at(s, 0.5), p95: at(s, 0.95), max: s.at(-1)! };
};
const sleep = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

export class UnitFieldBench {
  name = 'bench.unit-field';
  engine: Any;
  driver: Any;
  pg = false;
  token = '';
  member: Any;
  sent: string[] = [];
  base = `http://127.0.0.1:${process.env.OS_TEST_BENCH_PORT}/api/v1`;
  out: Any = { runs: [] };
  n = 0;

  async init() {}

  async start(ctx: Any) {
    ctx.hook('kernel:listening', () => {
      if (!process.env.OS_TEST_BENCH_OUT) return;
      setTimeout(() => {
        this.run(ctx).then(() => {
          writeFileSync(process.env.OS_TEST_BENCH_OUT!, JSON.stringify(this.out, null, 1));
          console.log('BENCH-DONE');
        }, (error) => { console.error('BENCH-FAILED', error); });
      }, 2000);
    });
  }

  // ── the hooks ───────────────────────────────────────────────────────────
  service: Any;

  bind(variant: Variant) {
    this.service.storeUnitRows(variant === 'on' ? { recordUnits: {} } : {});
    bindRecordUnitHooks(this.engine, this.service, this.logger);
  }
  logger = { info: () => {}, debug: () => {}, warn: (message: string) => { console.log('WARN', message); }, error: (message: string, meta: unknown) => { this.reports++; console.log('BENCH reported', message, JSON.stringify(meta).slice(0, 600)); } };
  reports = 0;

  kind: Kind = 'moved';
  /** The unit each record was last moved to, where records are written one by one. */
  unitOf = new Map<string, number>();
  data(values: Any, object: string, id?: string) {
    if (this.kind === 'left alone' || object === PLAIN) return values;
    if (this.kind === 'sent again') return { ...values, unit: UNITS[0] };
    const unit = id === undefined ? this.n % 2 : 1 - (this.unitOf.get(id) ?? 0);
    if (id !== undefined) this.unitOf.set(id, unit);
    return { ...values, unit: UNITS[unit] };
  }
  /** `measure` for each kind of update on each object. */
  async each(measure: (kind: string, object: string) => Promise<void>) {
    for (const object of [CASE, RULED]) {
      // What moves is last, so that a unit sent again is the one the record has.
      for (const kind of ['left alone', 'sent again', 'moved'] as Kind[]) {
        this.kind = kind;
        await measure(`${kind}, ${object === RULED ? 'with a rule' : 'no rule'}`, object);
      }
    }
    this.kind = 'moved';
  }

  // ── the writes ──────────────────────────────────────────────────────────
  ids(object: string, from: number, count: number) { return this.rows[object]!.slice(from, from + count); }
  rows: Record<string, string[]> = {};

  update(object: string, id: string, context = this.member) {
    this.n++;
    return this.engine.update(object, this.data({ amount: this.n, note: `note ${this.n}` }, object, id), { where: { id }, context });
  }

  /** `body` inside a caller's transaction. */
  inCallers(body: (context: Any) => Promise<unknown>) { return this.engine.transaction(body, this.member); }

  async http(method: string, path: string, body: unknown) {
    const send = () => fetch(this.base + path, { method, headers: { 'content-type': 'application/json', Origin: this.base.replace('127.0.0.1', 'localhost').replace('/api/v1', ''), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) }, body: JSON.stringify(body) });
    // The runs by the engine take longer than the server keeps an idle connection, so the first request after one can find it closed.
    const res = await send().catch((error: { cause?: { code?: string } }) => { if (error.cause?.code !== 'ECONNRESET') throw error; return send(); });
    const text = await res.text();
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 400)}`);
    return JSON.parse(text);
  }

  /** Time `work` under each variant in turn, the order turned round every round. */
  async compare(name: string, object: string, rounds: number, perRound: number, work: (i: number) => Promise<unknown>, bind = (v: Variant) => this.bind(v)) {
    const variants: Variant[] = ['off', 'on'];
    const times: Record<string, number[]> = {};
    const statements: Record<string, number> = {};
    let i = 0;
    const warm = Math.max(2, Math.ceil(rounds / 10));
    for (let round = -warm; round < rounds; round++) {
      for (const variant of round % 2 ? variants : [...variants].reverse()) {
        bind(variant);
        for (let k = 0; k < perRound; k++) {
          this.sent = [];
          const t = performance.now();
          await work(i++);
          const ms = performance.now() - t;
          if (round >= 0) (times[variant] ??= []).push(ms);
          statements[variant] = this.sent.length;
        }
      }
    }
    this.bind('off');
    const row: Any = { name, object };
    for (const v of variants) row[v] = { ...stats(times[v]!), statements: statements[v] };
    this.out.runs.push(row);
    const base = row[variants[0]!].p50;
    console.log('BENCH', name, object, variants.map((v) => `${v} ${row[v].p50.toFixed(2)}ms x${(row[v].p50 / base).toFixed(3)} p95 ${row[v].p95.toFixed(2)} [${row[v].statements}]`).join(' | '));
  }

  // ── the run ─────────────────────────────────────────────────────────────
  async run(ctx: Any) {
    this.engine = ctx.getService('objectql');
    this.service = ctx.getService('sharingRules');
    // What a save reports is reported here, and counted.
    this.service.logger = this.logger;
    this.driver = this.engine.getDriverForObject(CASE);
    this.pg = this.driver.knex.client.config.client === 'pg';
    this.out.database = this.pg ? (await this.driver.knex.raw('show server_version')).rows[0].server_version : `SQLite ${(await this.driver.knex.raw('select sqlite_version() as v'))[0].v} ${this.driver.knex.client.config.client}`;
    this.driver.knex.on('query', (q: Any) => { this.sent.push(q.sql); });
    this.bind('on');
    this.out.hooks = Object.fromEntries(['beforeUpdate', 'afterUpdate', 'beforeInsert', 'afterInsert'].map((event) => [event,
      (this.engine.hooks.get(event) ?? []).filter((h: Any) => !h.object || h.object === '*' || [h.object].flat().includes(CASE))
        .map((h: Any) => `${h.packageId}${h.requireTransaction ? ' (asks)' : ''}`)]));
    await this.people();
    const parts = (process.env.OS_TEST_BENCH_PARTS ?? 'one').split(',');
    for (const part of parts) {
      const t = performance.now();
      await (this as Any)[`part_${part}`]();
      console.log(`BENCH part ${part}: ${((performance.now() - t) / 1000).toFixed(0)} s, ${this.reports} errors reported`);
      this.out.reports = this.reports;
    }
  }

  async people() {
    const signIn = async (email: string, password: string) => { this.token = ''; this.token = (await this.http('POST', '/auth/sign-in/email', { email, password })).token; };
    const email = `m${Date.now()}@bench.test`;
    await signIn('admin@objectos.ai', 'admin123');
    await this.http('POST', '/auth/admin/create-user', { email, password: 'bench-member-pass-1', name: 'Bench Member', role: 'user' });
    await signIn(email, 'bench-member-pass-1');
    await this.http('POST', '/auth/change-password', { currentPassword: 'bench-member-pass-1', newPassword: 'bench-member-pass-2', revokeOtherSessions: false });
    await signIn(email, 'bench-member-pass-2');
    let seen: Any;
    this.engine.registerMiddleware(async (op: Any, next: () => Promise<void>) => { if (op.object === CASE && op.operation === 'insert' && !seen) seen = op.context; await next(); });
    await this.http('POST', `/data/${CASE}`, { name: 'first' });
    this.member = { ...seen };
    delete this.member.transaction;
    const tenant = this.member.tenantId ?? null;
    for (const id of UNITS) await this.driver.create('sys_business_unit', { id, name: id, kind: 'department', active: true, organization_id: tenant });
    await this.driver.create('sys_sharing_rule', {
      id: RULE, organization_id: tenant, name: RULE, label: RULE, object_name: RULED, criteria_json: '{"status":"open"}', access_level: 'read', active: true, managed_by: 'admin', customized: false,
      ...(process.env.OS_TEST_BENCH_RULE === 'names-its-unit'
        ? { recipient_type: 'business_unit', recipient_id: UNITS[0] }
        : { recipient_type: 'field', recipient_id: 'unit', recipient_expand_as: 'business_unit' }),
    });
    // Written through the engine once, so that the plugin binds what it binds on an object with a rule.
    await this.engine.update('sys_sharing_rule', { id: RULE, description: 'bench' }, { context: SYSTEM });
    await sleep(500);
    this.bind('on');
    for (const object of [CASE, RULED, PLAIN]) {
      this.rows[object] = [];
      for (let from = 0; from < ROWS; from += 500) {
        const made = await this.engine.insert(object, Array.from({ length: 500 }, (_, i) => ({ name: `case ${from + i}`, status: 'open', amount: i, due: '2026-12-27', note: from < 2000 ? 'bulk' : 'x', ...(object === PLAIN ? {} : { unit: UNITS[0] }) })), { context: this.member });
        this.rows[object]!.push(...made.map((r: Any) => r.id));
      }
    }
    await this.driver.knex.raw('analyze');
    this.out.grants = (await this.driver.find('sys_record_share', { object: 'sys_record_share', where: { source_id: RULE } })).length;
    if (this.out.grants !== ROWS) throw new Error(`the rule has ${this.out.grants} rows of ${ROWS}`);
  }

  async part_one() {
    const pick = (o: string, i: number) => this.rows[o]![2000 + (i % 2000)]!;
    await this.each(async (kind, object) => {
      await this.compare(`one update, ${kind}`, object, 16, 20, (i) => this.update(object, pick(object, i)));
      await this.compare(`one update, ${kind}, HTTP`, object, 16, 15, (i) => this.http('PATCH', `/data/${object}/${pick(object, i)}`, this.data({ amount: i, note: `h ${i}` }, object, pick(object, i))));
    });
    await this.compare('one update, A/A', PLAIN, 16, 20, (i) => this.update(PLAIN, pick(PLAIN, i)));
  }

  async part_bulk() {
    const r = Number(process.env.OS_TEST_BENCH_ROUNDS ?? 3);
    await this.each((kind, object) => this.compare(`bulk update of 2000, ${kind}`, object, r, 1,
      () => { this.n++; return this.engine.update(object, this.data({ amount: this.n }, object), { where: { note: 'bulk' }, multi: true, context: this.member }); }));
  }

  /** `count` sessions at once, each on rows of its own, for `ms`; with a rule write every `every` ms, where asked. */
  async stream(name: string, object: string, variant: Variant, count: number, ms: number, writer?: number) {
    this.bind(variant);
    const times: number[] = [];
    const failed: Record<string, number> = {};
    const until = performance.now() + ms;
    const waits: number[] = [];
    const rule = writer === undefined ? Promise.resolve() : (async () => {
      while (performance.now() < until) {
        const t = performance.now();
        await this.engine.update('sys_sharing_rule', { id: RULE, access_level: waits.length % 2 ? 'read' : 'edit' }, { context: SYSTEM });
        waits.push(performance.now() - t);
        await sleep(writer);
      }
    })();
    const t0 = performance.now();
    await Promise.all(Array.from({ length: count }, async (_, s) => {
      for (let i = 0; performance.now() < until; i++) {
        const t = performance.now();
        try { await this.update(object, this.rows[object]![2000 + s * 50 + (i % 50)]!); times.push(performance.now() - t); } catch (e: Any) { const k = String(e.code ?? e.message).slice(0, 80); failed[k] = (failed[k] ?? 0) + 1; }
      }
    }));
    const perSecond = times.length / ((performance.now() - t0) / 1000);
    await rule;
    this.bind('off');
    const row = { name, variant, count, perSecond, ...stats(times), failed, ...(writer === undefined ? {} : { ruleWrite: stats(waits) }) };
    this.out.runs.push(row);
    console.log('BENCH', JSON.stringify(row, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  }

  async part_many() {
    for (const count of [2, 24]) await this.each(async (kind, object) => {
      for (const v of ['off', 'on'] as Variant[]) await this.stream(`many sessions, ${kind}`, object, v, count, 4000);
    });
    if (this.pg) for (const v of ['off', 'on'] as Variant[]) await this.stream('many sessions and a rule write every 200 ms', RULED, v, 24, 8000, 200);
  }

  /** The default largest batch, saved as one transaction. */
  async part_batch() {
    await this.each((kind, object) => this.compare(`atomic batch of 501 updates, ${kind}, HTTP`, object, 2, 1, (i) => {
      const records = this.ids(object, 2000, 501).map((id) => ({ id, data: this.data({ amount: i, note: `batch ${i}` }, object, id) }));
      return this.http('POST', `/data/${object}/batch`, { operation: 'update', records, options: { atomic: true } });
    }));
  }

  /** What creates come to while a rule write holds the object's lock, or waits for it. */
  async part_held() {
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `h ${i}`, status: 'open', unit: UNITS[0] }));
    const writes: Record<string, () => Promise<unknown>> = {
      'one bulk insert of 1000': () => this.engine.insert(RULED, list(1000), { context: this.member }),
      'the same in an open transaction': () => this.engine.transaction((c: Any) => this.engine.insert(RULED, list(1000), { context: c }), this.member),
      'batch of 10 creates, HTTP': () => this.http('POST', `/data/${RULED}/batch`, { operation: 'create', records: list(10).map((data) => ({ data })) }),
      'batch of 10 creates in one transaction, HTTP': () => this.http('POST', `/data/${RULED}/batch`, { operation: 'create', records: list(10).map((data) => ({ data })), options: { atomic: true } }),
      'import of 1000 rows, HTTP': () => this.http('POST', `/data/${RULED}/import`, { format: 'json', rows: list(1000) }),
    };
    const lock = (mode: string, transaction: unknown, waitMs: number) => this.driver.objectLockFor(RULED)({ mode, transaction, waitMs });
    this.bind('on');
    for (const [name, write] of Object.entries(writes)) {
      const row: Any = { name };
      for (const state of ['free', 'held', 'waited for'] as const) {
        const open: Any[] = [];
        let waiting: Promise<unknown> | undefined;
        if (state !== 'free') open.push(await this.driver.beginTransaction());
        if (state === 'held') await lock('exclusive', open[0], 0);
        if (state === 'waited for') {
          await lock('shared', open[0], 0);
          open.push(await this.driver.beginTransaction());
          waiting = lock('exclusive', open[1], 600_000);
          await sleep(100);
        }
        this.reports = 0;
        const t = performance.now();
        await write();
        row[state] = { ms: performance.now() - t, reports: this.reports };
        if (open[0]) await this.driver.rollback(open[0]);
        await waiting;
        if (open[1]) await this.driver.rollback(open[1]);
      }
      this.out.runs.push(row);
      console.log('BENCH', JSON.stringify(row, (_k, v) => (typeof v === 'number' ? Math.round(v) : v)));
    }
    this.bind('off');
  }

  async part_insert() {
    for (const object of [CASE, RULED]) {
      const rule = object === RULED ? 'with a rule' : 'no rule';
      const one = (i: number) => ({ name: `i ${i}`, status: 'open', unit: UNITS[0] });
      await this.compare(`one insert, ${rule}`, object, 20, 20, (i) => this.engine.insert(object, one(i), { context: this.member }));
      await this.compare(`one insert, ${rule}, HTTP`, object, 20, 15, (i) => this.http('POST', `/data/${object}`, one(i)));
      await this.compare(`bulk insert of 1000, ${rule}`, object, 4, 1, () => this.engine.insert(object, Array.from({ length: 1000 }, (_, i) => one(i)), { context: this.member }));
    }
  }

  async part_lists() {
    const r = Number(process.env.OS_TEST_BENCH_ROUNDS ?? 4);
    await this.each(async (kind, object) => {
      const list = this.ids(object, 2000, 200);
      const entries = () => { this.n++; return list.map((id) => ({ where: { id }, data: this.data({ amount: this.n, note: `e ${this.n}` }, object, id) })); };
      await this.compare(`200 updates in the caller's transaction, ${kind}`, object, r, 1, () => this.inCallers(async (c) => { for (const id of list) await this.update(object, id, c); }));
      await this.compare(`updateEach of 200, ${kind}`, object, r, 1, () => this.engine.updateEach(object, entries(), { context: this.member }));
    });
  }
}
