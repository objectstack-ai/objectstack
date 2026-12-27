// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-unit leg's measuring half, a plugin of `./objectstack.config.ts`: it
 * runs inside the server `os dev` starts, so every write meets the hooks a default
 * stack binds. `../unit-field.mjs` starts the server and prints what this writes to
 * `$OS_TEST_BENCH_OUT`.
 *
 * No hook of ADR-0172 exists yet. The hooks here are stand-ins that ask for the unit
 * as its hook will, on an update that carries the business unit field, and send what
 * its D2 says one sends on an object with no such rule: the object's lock
 * (`objectLockFor`) and one read of the rules. On an update that leaves the field alone
 * the hook has no unit, and sends the read alone, after the commit. Each part names its
 * writes `moved` or `left alone`. The variants, taken in turn on the same rows:
 *
 *   off    no hook
 *   unit   a hook that asks for the write's unit and sends nothing
 *   lock   that, and the lock (SQLite needs none)
 *   full   that, and the lock and the read
 *   once   as full, with one lock and one read for a caller's whole transaction
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

type Any = any;
type Variant = 'off' | 'unit' | 'lock' | 'full' | 'once';

const CASE = 'benchuf_case';
const PLAIN = 'benchuf_plain';
const PKG = 'bench:unit-field';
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

  // ── the stand-ins ───────────────────────────────────────────────────────
  handle() { return this.engine.txStore.getStore()?.transaction; }

  async takeLock(object: string, waitMs: number, mode = 'shared', transaction = this.handle()) {
    const answer = await this.driver.objectLockFor(object)({ mode, transaction, waitMs });
    if (answer.lock === 'held' && answer.isolationLevel !== 'read_committed') throw new Error(`level ${answer.isolationLevel}`);
    return answer.lock !== 'not-had';
  }

  readRules(object: string) {
    return this.engine.find('sys_sharing_rule', { where: { object_name: object, recipient_type: 'field' }, context: SYSTEM });
  }

  bind(object: string, variant: Variant) {
    this.engine.unregisterHooksByPackage(PKG);
    if (variant === 'off') return;
    const done = new WeakSet<object>();
    this.engine.registerHook('afterUpdate', async (ctx: Any) => {
      const moved = 'unit' in ctx.input.data;
      if (variant === 'unit') return;
      // A write of many rows takes the lock and reads the rules once.
      const scope = ctx.dispatch?.scope;
      // `once`: one lock and one read for a whole transaction of the caller's.
      const key = variant === 'once' ? this.caller ?? scope : scope;
      if (key) { if (done.has(key)) return; done.add(key); }
      if (moved) await this.takeLock(object, 10_000);
      if (variant !== 'lock') await this.readRules(object);
    }, { object, packageId: PKG, priority: 180, requireTransaction: 'savepoint', transactionFields: ['unit'] });
  }
  caller: object | undefined;

  /** Whether the updates carry the business unit field. */
  moved = true;
  data(values: Any, object = CASE) { return this.moved && object === CASE ? { ...values, unit: null } : values; }
  /** `measure` for updates that carry the field, and for updates that do not: those know no lock and no unit. */
  async both(measure: (kind: string, variants: Variant[]) => Promise<void>, once = false) {
    this.moved = true;
    await measure('moved', [...(this.pg ? ['off', 'unit', 'lock', 'full'] : ['off', 'unit', 'full']) as Variant[], ...(once ? ['once' as Variant] : [])]);
    this.moved = false;
    try { await measure('left alone', ['off', 'full']); } finally { this.moved = true; }
  }

  /** The insert's stand-in: it asks without waiting, for two seconds in all for one call. */
  bindInsert(object: string, variant: 'off' | 'record' | 'call') {
    this.engine.unregisterHooksByPackage(PKG);
    if (variant === 'off') return;
    const calls = new WeakMap<object, { until?: number; over?: boolean }>();
    this.engine.registerHook('afterInsert', async (ctx: Any) => {
      const scope = ctx.dispatch?.scope ?? ctx;
      const call = calls.get(scope) ?? {};
      calls.set(scope, call);
      if (call.over) return;
      for (let pause = 10; ; pause = Math.min(pause * 2, 500)) {
        const had = this.handle()
          ? await this.takeLock(object, 0) && (await this.readRules(object), true)
          : await this.engine.transaction(async (c: Any) => {
            await this.driver.find(object, { object, where: { id: ctx.result?.id }, fields: ['id'] }, { transaction: c.transaction, lockRows: true, skipLockedRows: true });
            return await this.takeLock(object, 0) && (await this.readRules(object), true);
          }, SYSTEM);
        if (had) { if (variant === 'call') call.over = true; return; }
        call.until ??= Date.now() + 2000;
        if (Date.now() >= call.until) { call.over = true; this.gaveUp++; return; }
        await sleep(pause);
      }
    }, { object, packageId: PKG, priority: 180 });
  }
  gaveUp = 0;

  // ── the writes ──────────────────────────────────────────────────────────
  ids(object: string, from: number, count: number) { return this.rows[object]!.slice(from, from + count); }
  rows: Record<string, string[]> = {};

  update(object: string, id: string, context = this.member) {
    this.n++;
    return this.engine.update(object, this.data({ amount: this.n, note: `note ${this.n}` }, object), { where: { id }, context });
  }

  /** `body` inside a caller's transaction. */
  inCallers(body: (context: Any) => Promise<unknown>) {
    return this.engine.transaction(async (context: Any) => {
      this.caller = {};
      try { return await body(context); } finally { this.caller = undefined; }
    }, this.member);
  }

  async http(method: string, path: string, body: unknown) {
    const send = () => fetch(this.base + path, { method, headers: { 'content-type': 'application/json', Origin: this.base.replace('127.0.0.1', 'localhost').replace('/api/v1', ''), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) }, body: JSON.stringify(body) });
    // The runs by the engine take longer than the server keeps an idle connection, so the first request after one can find it closed.
    const res = await send().catch((error: { cause?: { code?: string } }) => { if (error.cause?.code !== 'ECONNRESET') throw error; return send(); });
    const text = await res.text();
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 400)}`);
    return JSON.parse(text);
  }

  /** Time `work` under each variant in turn, the order turned round every round. */
  async compare(name: string, object: string, variants: Variant[], rounds: number, perRound: number, work: (variant: Variant, i: number) => Promise<unknown>, bind = (v: Variant) => this.bind(object, v)) {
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
          await work(variant, i++);
          const ms = performance.now() - t;
          if (round >= 0) (times[variant] ??= []).push(ms);
          statements[variant] = this.sent.length;
        }
      }
    }
    this.engine.unregisterHooksByPackage(PKG);
    const row: Any = { name, object };
    for (const v of variants) row[v] = { ...stats(times[v]!), statements: statements[v] };
    this.out.runs.push(row);
    const base = row[variants[0]!].p50;
    console.log('BENCH', name, object, variants.map((v) => `${v} ${row[v].p50.toFixed(2)}ms x${(row[v].p50 / base).toFixed(3)} p95 ${row[v].p95.toFixed(2)} [${row[v].statements}]`).join(' | '));
  }

  // ── the run ─────────────────────────────────────────────────────────────
  async run(ctx: Any) {
    this.engine = ctx.getService('objectql');
    this.driver = this.engine.getDriverForObject(CASE);
    this.pg = this.driver.knex.client.config.client === 'pg';
    this.out.database = this.pg ? (await this.driver.knex.raw('show server_version')).rows[0].server_version : `SQLite ${(await this.driver.knex.raw('select sqlite_version() as v'))[0].v} ${this.driver.knex.client.config.client}`;
    this.driver.knex.on('query', (q: Any) => { this.sent.push(q.sql); });
    this.out.hooks = Object.fromEntries(['beforeUpdate', 'afterUpdate', 'beforeInsert', 'afterInsert'].map((event) => [event,
      (this.engine.hooks.get(event) ?? []).filter((h: Any) => !h.object || h.object === '*' || [h.object].flat().includes(CASE))
        .map((h: Any) => `${h.packageId}${h.requireTransaction ? ' (asks)' : ''}`)]));
    await this.people();
    const parts = (process.env.OS_TEST_BENCH_PARTS ?? 'one').split(',');
    for (const part of parts) {
      const t = performance.now();
      await (this as Any)[`part_${part}`]();
      console.log(`BENCH part ${part}: ${((performance.now() - t) / 1000).toFixed(0)} s`);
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
    for (const object of [CASE, PLAIN]) {
      this.rows[object] = [];
      for (let from = 0; from < ROWS; from += 500) {
        const made = await this.engine.insert(object, Array.from({ length: 500 }, (_, i) => ({ name: `case ${from + i}`, status: 'open', amount: i, due: '2026-12-27', note: from < 2000 ? 'bulk' : 'x' })), { context: this.member });
        this.rows[object]!.push(...made.map((r: Any) => r.id));
      }
    }
    await this.driver.knex.raw('analyze');
  }

  async part_one() {
    const pick = (o: string, i: number) => this.rows[o]![2000 + (i % 2000)]!;
    await this.both(async (kind, variants) => {
      await this.compare(`one update, ${kind}`, CASE, variants, 30, 20, (_v, i) => this.update(CASE, pick(CASE, i)));
      await this.compare(`one update, ${kind}, HTTP`, CASE, variants, 20, 15, (_v, i) => this.http('PATCH', `/data/${CASE}/${pick(CASE, i)}`, this.data({ amount: i, note: `h ${i}` })));
    });
    await this.compare('one update, A/A', PLAIN, ['off', 'unit' as Variant], 30, 20, (_v, i) => this.update(PLAIN, pick(PLAIN, i)), () => { this.engine.unregisterHooksByPackage(PKG); });
  }

  async part_bulk() {
    const r = Number(process.env.OS_TEST_BENCH_ROUNDS ?? 5);
    await this.both((kind, variants) => this.compare(`bulk update of 2000, ${kind}`, CASE, variants.filter((v) => v === 'off' || v === 'full'), r, 1,
      () => { this.n++; return this.engine.update(CASE, this.data({ amount: this.n }), { where: { note: 'bulk' }, multi: true, context: this.member }); }));
  }

  /** `count` sessions at once, each on rows of its own, for `ms`; with a rule write every `every` ms, where asked. */
  async stream(name: string, variant: Variant, count: number, ms: number, writer?: number) {
    this.bind(CASE, variant);
    const times: number[] = [];
    const failed: Record<string, number> = {};
    const until = performance.now() + ms;
    const waits: number[] = [];
    const holds: number[] = [];
    const rule = writer === undefined ? Promise.resolve() : (async () => {
      while (performance.now() < until) {
        const transaction = await this.driver.beginTransaction();
        const t = performance.now();
        await this.takeLock(CASE, 60_000, 'exclusive', transaction);
        waits.push(performance.now() - t);
        const h = performance.now();
        await this.driver.execute("delete from sys_record_share where source = 'rule' and source_id = 'no-such-rule'", [], { transaction });
        await this.driver.commit(transaction);
        holds.push(performance.now() - h);
        await sleep(writer);
      }
    })();
    const t0 = performance.now();
    await Promise.all(Array.from({ length: count }, async (_, s) => {
      for (let i = 0; performance.now() < until; i++) {
        const t = performance.now();
        try { await this.update(CASE, this.rows[CASE]![2000 + s * 50 + (i % 50)]!); times.push(performance.now() - t); } catch (e: Any) { const k = String(e.code ?? e.message).slice(0, 80); failed[k] = (failed[k] ?? 0) + 1; }
      }
    }));
    const perSecond = times.length / ((performance.now() - t0) / 1000);
    await rule;
    this.engine.unregisterHooksByPackage(PKG);
    const row = { name, variant, count, perSecond, ...stats(times), failed, ...(writer === undefined ? {} : { ruleWait: stats(waits), ruleHold: stats(holds) }) };
    this.out.runs.push(row);
    console.log('BENCH', JSON.stringify(row, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  }

  async part_many() {
    for (const count of [2, 8, 24]) await this.both(async (kind) => {
      for (let round = 0; round < 2; round++) for (const v of ['off', 'full'] as Variant[]) await this.stream(`many sessions, ${kind}`, v, count, 4000);
    });
    if (this.pg) for (const count of [8, 24]) for (const v of ['off', 'full'] as Variant[]) await this.stream('many sessions and a rule write every 200 ms', v, count, 8000, 200);
  }

  /** The default largest batch, saved as one transaction. */
  async part_batch() {
    const ids = this.ids(CASE, 2000, 501);
    await this.both((kind, variants) => this.compare(`atomic batch of 501 updates, ${kind}, HTTP`, CASE, variants.filter((v) => v === 'off' || v === 'full'), 3, 1, (_v, i) =>
      this.http('POST', `/data/${CASE}/batch`, { operation: 'update', records: ids.map((id) => ({ id, data: this.data({ amount: i, note: `batch ${i}` }) })), options: { atomic: true } })));
  }

  /** What creates come to while a rule write holds the object's lock, or waits for it. */
  async part_held() {
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `h ${i}`, status: 'open' }));
    const writes: Record<string, () => Promise<unknown>> = {
      'one bulk insert of 1000': () => this.engine.insert(CASE, list(1000), { context: this.member }),
      'the same in an open transaction': () => this.engine.transaction((c: Any) => this.engine.insert(CASE, list(1000), { context: c }), this.member),
      'batch of 10 creates, HTTP': () => this.http('POST', `/data/${CASE}/batch`, { operation: 'create', records: list(10).map((data) => ({ data })) }),
      'batch of 10 creates in one transaction, HTTP': () => this.http('POST', `/data/${CASE}/batch`, { operation: 'create', records: list(10).map((data) => ({ data })), options: { atomic: true } }),
      'import of 1000 rows, HTTP': () => this.http('POST', `/data/${CASE}/import`, { format: 'json', rows: list(1000) }),
    };
    this.bindInsert(CASE, 'call');
    for (const [name, write] of Object.entries(writes)) {
      const row: Any = { name };
      for (const state of ['free', 'held', 'waited for'] as const) {
        const open: Any[] = [];
        let waiting: Promise<unknown> | undefined;
        if (state !== 'free') open.push(await this.driver.beginTransaction());
        if (state === 'held') await this.takeLock(CASE, 0, 'exclusive', open[0]);
        if (state === 'waited for') {
          await this.takeLock(CASE, 0, 'shared', open[0]);
          open.push(await this.driver.beginTransaction());
          waiting = this.takeLock(CASE, 600_000, 'exclusive', open[1]);
          await sleep(100);
        }
        this.gaveUp = 0;
        const t = performance.now();
        await write();
        row[state] = { ms: performance.now() - t, callsWithoutLock: this.gaveUp };
        if (open[0]) await this.driver.rollback(open[0]);
        await waiting;
        if (open[1]) await this.driver.rollback(open[1]);
      }
      this.out.runs.push(row);
      console.log('BENCH', JSON.stringify(row, (_k, v) => (typeof v === 'number' ? Math.round(v) : v)));
    }
    this.engine.unregisterHooksByPackage(PKG);
  }

  async part_insert() {
    const bind = (v: Variant) => this.bindInsert(CASE, v === 'off' ? 'off' : 'call');
    await this.compare('one insert', CASE, ['off', 'full'], 30, 20, (_v, i) => this.engine.insert(CASE, { name: `i ${i}`, status: 'open' }, { context: this.member }), bind);
    await this.compare('one insert, HTTP', CASE, ['off', 'full'], 20, 15, (_v, i) => this.http('POST', `/data/${CASE}`, { name: `i ${i}`, status: 'open' }), bind);
    const many = () => Array.from({ length: 1000 }, (_, i) => ({ name: `b ${i}`, status: 'open' }));
    await this.compare('bulk insert of 1000 (full: once a call, unit: each record)', CASE, ['off', 'full', 'unit'], 6, 1, () => this.engine.insert(CASE, many(), { context: this.member }),
      (v) => this.bindInsert(CASE, v === 'off' ? 'off' : v === 'unit' ? 'record' : 'call'));
  }

  async part_lists() {
    const list = this.ids(CASE, 2000, 200);
    const r = Number(process.env.OS_TEST_BENCH_ROUNDS ?? 8);
    const entries = () => { this.n++; return list.map((id) => ({ where: { id }, data: this.data({ amount: this.n, note: `e ${this.n}` }) })); };
    await this.both(async (kind, variants) => {
      const alone = variants.filter((v) => v !== 'once');
      await this.compare(`200 updates, ${kind}`, CASE, alone, r, 1, async () => { for (const id of list) await this.update(CASE, id); });
      await this.compare(`200 updates in the caller's transaction, ${kind}`, CASE, variants, r, 1, () => this.inCallers(async (c) => { for (const id of list) await this.update(CASE, id, c); }));
      await this.compare(`updateEach of 200, ${kind}`, CASE, variants, r * 2, 1, () => this.engine.updateEach(CASE, entries(), { context: this.member }));
      await this.compare(`updateEach of 200 in the caller's transaction, ${kind}`, CASE, variants, r * 2, 1, () => this.inCallers((c) => this.engine.updateEach(CASE, entries(), { context: c })));
    }, true);
  }
}
