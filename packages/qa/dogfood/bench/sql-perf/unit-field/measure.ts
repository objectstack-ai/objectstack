// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-unit leg's measuring half, a plugin of `./objectstack.config.ts`: it
 * runs inside the server `os dev` starts, so every write meets the hooks a default
 * stack binds. `../unit-field.mjs` starts the server and prints what this writes to
 * `$OS_TEST_BENCH_OUT`.
 *
 * No hook of ADR-0172 exists yet. The hooks here are stand-ins that send what its D2
 * says one sends on an object with no such rule: the object's lock (PostgreSQL) and
 * one read of the rules. Four variants, taken in turn on the same rows:
 *
 *   off    no hook
 *   unit   a hook that asks for the write's transaction and sends nothing
 *   lock   that, and the lock
 *   full   that, and the lock and the read
 *
 * Inside a caller's transaction a write of the last three runs in one savepoint of
 * it, opened with `runInSavepoint`, where D2 has the engine open one.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { runInSavepoint } from '@objectstack/objectql';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Variant = 'off' | 'unit' | 'lock' | 'full' | 'once';

const CASE = 'benchuf_case';
const PLAIN = 'benchuf_plain';
const PKG = 'bench:unit-field';
const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const ROWS = 4000;
const LOCK_CLASS = 46292;
const keyOf = (object: string) => createHash('sha256').update(object).digest().readInt32BE(0);
const at = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
const stats = (values: number[]) => {
  const s = values.toSorted((a, b) => a - b);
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
  out: Any = { runs: [], notes: {} };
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

  async takeLock(object: string, wait: boolean) {
    if (!this.pg) return true;
    const call = wait ? 'pg_advisory_xact_lock_shared' : 'pg_try_advisory_xact_lock_shared';
    const answer: Any = await this.driver.execute(
      `select ${call}(?, ?)::text as had, current_setting('transaction_isolation') as level`, [LOCK_CLASS, keyOf(object)], { transaction: this.handle() });
    const row = (answer.rows ?? answer)[0];
    if (row.level !== 'read committed') throw new Error(`level ${row.level}`);
    return row.had !== 'false';
  }

  readRules(object: string) {
    return this.engine.find('sys_sharing_rule', { where: { object_name: object, recipient_type: 'field' }, context: SYSTEM });
  }

  bind(object: string, variant: Variant) {
    this.engine.unregisterHooksByPackage(PKG);
    if (variant === 'off') return;
    const done = new WeakSet<object>();
    this.engine.registerHook('afterUpdate', async (ctx: Any) => {
      if (variant === 'unit') return;
      // A write of many rows takes the lock and reads the rules once.
      const scope = ctx.dispatch?.scope;
      // `once`: one lock and one read for a whole transaction of the caller's.
      const key = variant === 'once' ? this.caller ?? scope : scope;
      if (key) { if (done.has(key)) return; done.add(key); }
      await this.takeLock(object, true);
      if (variant !== 'lock') await this.readRules(object);
    }, { object, packageId: PKG, priority: 180, requireTransaction: true });
  }
  caller: object | undefined;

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
          ? await this.takeLock(object, false) && (await this.readRules(object), true)
          : await this.engine.transaction(async (c: Any) => {
            await this.driver.find(object, { object, where: { id: ctx.result?.id }, fields: ['id'] }, { transaction: c.transaction, lockRows: true, skipLockedRows: true });
            return await this.takeLock(object, false) && (await this.readRules(object), true);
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
    return this.engine.update(object, { amount: this.n, note: `note ${this.n}` }, { where: { id }, context });
  }

  /** `body` inside a caller's transaction; a write goes through `write`, in a savepoint where a hook asks for one. */
  inCallers(variant: Variant, body: (write: (w: (c: Any) => Promise<unknown>) => Promise<unknown>) => Promise<unknown>) {
    return this.engine.transaction(async (c: Any) => {
      const bare = { ...c };
      delete bare.transaction;
      this.caller = {};
      try {
        return await body((w) => (variant === 'off' ? w(bare) : runInSavepoint(this.engine, () => w(bare))));
      } finally { this.caller = undefined; }
    }, this.member);
  }

  async http(method: string, path: string, body: unknown) {
    const res = await fetch(this.base + path, { method, headers: { 'content-type': 'application/json', Origin: this.base.replace('127.0.0.1', 'localhost').replace('/api/v1', ''), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) }, body: JSON.stringify(body) });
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
      for (const variant of round % 2 ? variants : variants.toReversed()) {
        bind(variant);
        for (let k = 0; k < perRound; k++) {
          this.sent = [];
          const t = performance.now();
          await work(variant, i++);
          const ms = performance.now() - t;
          if (round >= 0) (times[variant] ??= []).push(ms);
          statements[variant] = this.sent.length;
        }
        if (this.traces && round === -1) this.out.notes[`${name} ${variant}`] = this.sent.slice(0, 40).map((s) => s.slice(0, 160));
      }
    }
    this.engine.unregisterHooksByPackage(PKG);
    const row: Any = { name, object };
    for (const v of variants) row[v] = { ...stats(times[v]!), statements: statements[v] };
    this.out.runs.push(row);
    const base = row[variants[0]!].p50;
    console.log('BENCH', name, object, variants.map((v) => `${v} ${row[v].p50.toFixed(2)}ms x${(row[v].p50 / base).toFixed(3)} p95 ${row[v].p95.toFixed(2)} [${row[v].statements}]`).join(' | '));
  }
  traces = process.env.OS_TEST_BENCH_TRACE === '1';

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
    if (this.pg) await this.driver.knex.raw('analyze'); else await this.driver.knex.raw('analyze');
  }

  async part_one() {
    const all: Variant[] = this.pg ? ['off', 'unit', 'lock', 'full'] : ['off', 'unit', 'full'];
    const pick = (o: string, i: number) => this.rows[o]![2000 + (i % 2000)]!;
    await this.compare('one update', CASE, all, 30, 20, (_v, i) => this.update(CASE, pick(CASE, i)));
    await this.compare('one update, A/A', PLAIN, ['off', 'unit' as Variant], 30, 20, (_v, i) => this.update(PLAIN, pick(PLAIN, i)), () => { this.engine.unregisterHooksByPackage(PKG); });
    await this.compare('one update, HTTP', CASE, all, 20, 15, (_v, i) => this.http('PATCH', `/data/${CASE}/${pick(CASE, i)}`, { amount: i, note: `h ${i}` }));
  }

  async part_bulk() {
    const all: Variant[] = this.pg ? ['off', 'unit', 'lock', 'full'] : ['off', 'unit', 'full'];
    const r = Number(process.env.OS_TEST_BENCH_ROUNDS ?? 5);
    await this.compare('bulk update of 2000', CASE, all, r, 1, () => { this.n++; return this.engine.update(CASE, { amount: this.n }, { where: { note: 'bulk' }, multi: true, context: this.member }); });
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
      const knexConfig = this.driver.knex.client.connectionSettings;
      const { Client } = this.driver.knex.client.driver;
      const client = new Client(knexConfig);
      await client.connect();
      while (performance.now() < until) {
        await client.query('begin');
        const t = performance.now();
        await client.query('select pg_advisory_xact_lock($1, $2)', [LOCK_CLASS, keyOf(CASE)]);
        waits.push(performance.now() - t);
        const h = performance.now();
        await client.query("delete from sys_record_share where source = 'rule' and source_id = 'no-such-rule'");
        await client.query('commit');
        holds.push(performance.now() - h);
        await sleep(writer);
      }
      await client.end();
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
    for (const count of [2, 8, 24]) for (let round = 0; round < 2; round++) for (const v of (this.pg ? ['off', 'unit', 'full'] : ['off', 'full']) as Variant[]) await this.stream('many sessions', v, count, 4000);
    if (this.pg) for (const count of [8, 24]) for (const v of ['off', 'full'] as Variant[]) await this.stream('many sessions and a rule write every 200 ms', v, count, 8000, 200);
  }

  /** While it runs, an update that names the open transaction goes in a savepoint of it: what D2 has the engine do. */
  async savepoints<T>(variant: Variant, body: () => Promise<T>): Promise<T> {
    const engine = this.engine;
    const update = engine.update;
    if (variant !== 'off') {
      engine.update = (object: string, data: Any, options: Any) => {
        const open = this.handle();
        if (object !== CASE || !open || (options?.context?.transaction && options.context.transaction !== open)) return update.call(engine, object, data, options);
        const context = { ...options.context };
        delete context.transaction;
        return runInSavepoint(engine, () => update.call(engine, object, data, { ...options, context }));
      };
    }
    try { return await body(); } finally { delete engine.update; if (engine.update !== update) engine.update = update; }
  }

  /** The default largest batch, saved as one transaction. */
  async part_batch() {
    const ids = this.ids(CASE, 2000, 501);
    const all: Variant[] = ['off', 'full', 'once'];
    await this.compare('atomic batch of 501 updates, HTTP', CASE, all, 4, 1, (v, i) => {
      this.caller = {};
      return this.savepoints(v, () => this.http('POST', `/data/${CASE}/batch`, { operation: 'update', records: ids.map((id) => ({ id, data: { amount: i, note: `batch ${i}` } })), options: { atomic: true } }));
    });
    this.caller = undefined;
  }

  /** What creates come to while a rule write holds the object's lock, or waits for it. */
  async part_held() {
    const { Client } = this.driver.knex.client.driver;
    const open = async () => { const c = new Client(this.driver.knex.client.connectionSettings); await c.connect(); await c.query('begin'); return c; };
    const lock = (c: Any, form = '') => c.query(`select pg_advisory_xact_lock${form}($1, $2)`, [LOCK_CLASS, keyOf(CASE)]);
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
        const clients: Any[] = [];
        let waiting: Promise<unknown> | undefined;
        if (state === 'held') { clients.push(await open()); await lock(clients[0]); }
        if (state === 'waited for') { clients.push(await open(), await open()); await lock(clients[0], '_shared'); waiting = lock(clients[1]); await sleep(100); }
        this.gaveUp = 0;
        const t = performance.now();
        await write();
        row[state] = { ms: performance.now() - t, callsWithoutLock: this.gaveUp };
        await clients[0]?.query('rollback'); await waiting; await clients[1]?.query('rollback');
        for (const c of clients) await c.end();
      }
      this.out.runs.push(row);
      console.log('BENCH', JSON.stringify(row, (_k, v) => (typeof v === 'number' ? Math.round(v) : v)));
    }
    this.engine.unregisterHooksByPackage(PKG);
  }

  /** What a write pays that opens no unit for the rules: `settle` as the insert of D2 does it, `read` one read of the rules after the commit. */
  async part_after() {
    const pick = (i: number) => this.rows[CASE]![2000 + (i % 2000)]!;
    const bind = (event: string) => (v: string) => {
      this.engine.unregisterHooksByPackage(PKG);
      if (v === 'off') return;
      this.engine.registerHook(event, async (ctx: Any) => {
        if (v === 'read' || this.handle()) { if (v !== 'read') await this.takeLock(CASE, false); await this.readRules(CASE); return; }
        await this.engine.transaction(async (c: Any) => {
          await this.driver.find(CASE, { object: CASE, where: { id: ctx.result?.id }, fields: ['id'] }, { transaction: c.transaction, lockRows: true, skipLockedRows: true });
          await this.takeLock(CASE, false); await this.readRules(CASE);
        }, SYSTEM);
      }, { object: CASE, packageId: PKG, priority: 180 });
    };
    const three = ['off', 'read', 'settle'] as Any[];
    await this.compare('one update, after the commit', CASE, three, 15, 20, (_v, i) => this.update(CASE, pick(i)), bind('afterUpdate') as Any);
    await this.compare('one update, after the commit, HTTP', CASE, three, 15, 15, (_v, i) => this.http('PATCH', `/data/${CASE}/${pick(i)}`, { amount: i, note: `h ${i}` }), bind('afterUpdate') as Any);
    await this.compare('one insert, after the commit, HTTP', CASE, three, 15, 15, (_v, i) => this.http('POST', `/data/${CASE}`, { name: `i ${i}`, status: 'open' }), bind('afterInsert') as Any);
    const ids = this.ids(CASE, 2000, 501);
    await this.compare('atomic batch of 501 updates, one read for each', CASE, ['off', 'read'] as Any[], 3, 1, (_v, i) => this.http('POST', `/data/${CASE}/batch`, { operation: 'update', records: ids.map((id) => ({ id, data: { amount: i, note: `batch ${i}` } })), options: { atomic: true } }), bind('afterUpdate') as Any);
  }

  async part_profile() {
    const { Session } = await import('node:inspector/promises');
    const session = new Session(); session.connect();
    await session.post('Profiler.enable');
    for (let i = 0; i < 50; i++) await this.update(CASE, this.rows[CASE]![2000 + i]!);
    let db = 0; const started = new Map<string, number>();
    const on = (q: Any) => started.set(q.__knexQueryUid, performance.now());
    const off = (_r: Any, q: Any) => { db += performance.now() - (started.get(q.__knexQueryUid) ?? performance.now()); };
    this.driver.knex.on('query', on); this.driver.knex.on('query-response', off);
    await session.post('Profiler.start');
    const t = performance.now(); const cpu = process.cpuUsage();
    for (let i = 0; i < 300; i++) await this.update(CASE, this.rows[CASE]![2000 + i]!);
    const used = process.cpuUsage(cpu);
    console.log('BENCH profile per update: wall', ((performance.now() - t) / 300).toFixed(2), 'cpu', ((used.user + used.system) / 3e5).toFixed(2), 'db wait', (db / 300).toFixed(2));
    const { profile } = await session.post('Profiler.stop') as Any;
    writeFileSync('/tmp/uf.cpuprofile', JSON.stringify(profile));
    this.driver.knex.off('query', on); this.driver.knex.off('query-response', off);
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
    const all: Variant[] = this.pg ? ['off', 'unit', 'lock', 'full'] : ['off', 'unit', 'full'];
    const withOnce: Variant[] = [...all, 'once'];
    const list = this.ids(CASE, 2000, 200);
    const r = Number(process.env.OS_TEST_BENCH_ROUNDS ?? 8);
    await this.compare('200 updates', CASE, all, r, 1, async () => { for (const id of list) await this.update(CASE, id); });
    await this.compare("200 updates in the caller's transaction", CASE, withOnce, r, 1, (v) => this.inCallers(v, async (write) => { for (const id of list) await write((c) => this.update(CASE, id, c)); }));
    const entries = () => { this.n++; return list.map((id) => ({ where: { id }, data: { amount: this.n, note: `e ${this.n}` } })); };
    await this.compare('updateEach of 200', CASE, withOnce, r * 2, 1, () => this.engine.updateEach(CASE, entries(), { context: this.member }));
    await this.compare("updateEach of 200 in the caller's transaction", CASE, withOnce, r * 2, 1, (v) => this.inCallers(v, (write) => write((c) => this.engine.updateEach(CASE, entries(), { context: c }))));
  }
}
