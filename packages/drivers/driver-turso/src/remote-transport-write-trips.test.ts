// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44126] A row write on the remote face is ONE round trip, and nothing else
 * about it changed.
 *
 * `create`, `update` and `upsert` sent the write, waited, and then sent a
 * SELECT that reads the row back. They now send the two as one `'write'` batch.
 *
 * ## How "nothing else changed" is held
 *
 * Every case runs twice, on two fresh databases: over the client as it is, and
 * over {@link asTwoTrips}, which answers a batch by sending its statements one
 * by one. That is what the transport did before, statement for statement. The
 * two answers, the two errors and the rows left behind must be equal. The
 * literals beside them say what the answer is, so two arms failing alike do not
 * pass.
 *
 * ## The three clients
 *
 *  - `file`: the real `@libsql/client` over its embedded engine.
 *  - `http`: the real `@libsql/client` HTTP client, answered in this process by
 *    {@link hranaServer}. It is the transport of a hosted environment, so this
 *    is where requests are counted and where an answer can be lost.
 *  - `sqld http` / `sqld ws`: the server a hosted database runs, when
 *    `OS_TEST_SQLD_BIN` names a binary (`turso-remote-relax-not-null-sqld.test.ts`
 *    says where to get one). CI has none and skips them.
 *
 * Trips are counted, never timed.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createClient, type Client, type InStatement, type ResultSet } from '@libsql/client';
import { makeLibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';
import { asSingleStatementError } from './remote-batch-error.js';
import { withExactIntegers } from './remote-exact-integers.js';
import { RemoteTransport } from './remote-transport.js';
import { TursoDriver } from './turso-driver.js';

// ── The http client's other end ───────────────────────────────────────────────

/** What a test may do to the next request: drop it before it runs, or drop its answer after. */
type Loss = 'request' | 'answer';

interface HranaServer {
  fetch: typeof globalThis.fetch;
  /** Requests received so far. */
  requests(): number;
  lose(what: Loss, error: Error): void;
  close(): void;
}

interface HranaStmt { sql?: string; sql_id?: number; args?: Array<{ type: string; value?: string | number }> }
type HranaCond = { type: 'ok' | 'error'; step: number } | { type: 'not'; cond: HranaCond } | { type: 'and'; conds: HranaCond[] };
interface HranaRequest { type: string; sql?: string; sql_id?: number; stmt?: HranaStmt; batch?: { steps: Array<{ stmt: HranaStmt; condition?: HranaCond }> } }
interface BoundStatement {
  readonly reader: boolean;
  safeIntegers(): BoundStatement;
  raw(): BoundStatement;
  columns(): Array<{ name: string; type: string | null }>;
  all(...args: unknown[]): unknown[][];
  run(...args: unknown[]): { changes: number };
}

/**
 * Hrana over HTTP, version 2, JSON: as much of it as the client sends for
 * `execute` and `batch`. One request is one pass over the database, so a batch
 * is never interleaved with another request.
 */
function hranaServer(): HranaServer {
  const { raw: db } = makeLibsqlSqliteStub();
  const prepare = (sql: string) => db.prepare(sql) as unknown as BoundStatement;
  let requests = 0;
  let loss: { what: Loss; error: Error } | undefined;

  const encode = (v: unknown) =>
    v === null ? { type: 'null' }
    : typeof v === 'bigint' ? { type: 'integer', value: String(v) }
    : typeof v === 'number' ? { type: 'float', value: v }
    : { type: 'text', value: v };
  const refusal = (e: unknown) => {
    const { code = '', message } = e as { code?: string; message: string };
    // As sqld words them: a constraint by its base code, the rest as unknown.
    return { message: `SQLite error: ${message}`, code: code.startsWith('SQLITE_CONSTRAINT') ? 'SQLITE_CONSTRAINT' : 'SQLITE_UNKNOWN' };
  };

  const answer = (body: { requests: HranaRequest[] }) => {
    const stored = new Map<number, string>();
    const run = (stmt: HranaStmt) => {
      const prepared = prepare(stmt.sql ?? stored.get(stmt.sql_id!)!).safeIntegers();
      const args = (stmt.args ?? []).map((a) => (a.type === 'null' ? null : a.type === 'integer' ? BigInt(a.value!) : a.value));
      if (!prepared.reader) return { cols: [], rows: [], affected_row_count: prepared.run(...args).changes, last_insert_rowid: null };
      const cols = prepared.columns().map((c) => ({ name: c.name, decltype: c.type }));
      return { cols, rows: prepared.raw().all(...args).map((row) => row.map(encode)), affected_row_count: 0, last_insert_rowid: null };
    };
    const runBatch = (steps: NonNullable<HranaRequest['batch']>['steps']) => {
      const results: unknown[] = [];
      const errors: unknown[] = [];
      const holds = (c: HranaCond | undefined): boolean =>
        c === undefined ? true
        : c.type === 'not' ? !holds(c.cond)
        : c.type === 'and' ? c.conds.every(holds)
        : c.type === 'ok' ? results[c.step] !== null : errors[c.step] !== null;
      steps.forEach(({ stmt, condition }, i) => {
        results[i] = null;
        errors[i] = null;
        if (!holds(condition)) return;
        try { results[i] = run(stmt); } catch (e) { errors[i] = refusal(e); }
      });
      return { step_results: results, step_errors: errors };
    };
    return body.requests.map((request) => {
      try {
        if (request.type === 'store_sql') stored.set(request.sql_id!, request.sql!);
        const result = request.type === 'execute' ? run(request.stmt!) : request.type === 'batch' ? runBatch(request.batch!.steps) : undefined;
        return { type: 'ok', response: { type: request.type, ...(result && { result }) } };
      } catch (e) {
        return { type: 'error', error: refusal(e) };
      }
    });
  };

  return {
    fetch: (async (request: Request) => {
      requests += 1;
      const lost = loss;
      loss = undefined;
      const body = (await request.json()) as { requests: HranaRequest[] };
      if (lost?.what === 'request') throw lost.error;
      const results = answer(body);
      if (lost?.what === 'answer') throw lost.error;
      return new Response(JSON.stringify({ baton: null, base_url: null, results }), { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch,
    requests: () => requests,
    lose: (what, error) => { loss = { what, error }; },
    close: () => db.close(),
  };
}

// ── The databases ─────────────────────────────────────────────────────────────

const DDL = [
  `CREATE TABLE "parent" ("id" TEXT PRIMARY KEY)`,
  `CREATE TABLE "orders" ("id" TEXT PRIMARY KEY, "org" TEXT, "code" TEXT UNIQUE, "title" TEXT NOT NULL DEFAULT 'untitled',
     "amount" REAL, "big" INTEGER, "paid" INTEGER, "meta" TEXT, "shout" TEXT GENERATED ALWAYS AS (upper("title")) VIRTUAL,
     "stamp" TEXT, "parent_id" TEXT REFERENCES "parent"("id") DEFERRABLE INITIALLY DEFERRED, "created_at" TEXT DEFAULT 'then')`,
  // Written by the database after the row, so only a read of the row sees it.
  `CREATE TRIGGER "orders_stamp" AFTER INSERT ON "orders" BEGIN UPDATE "orders" SET "stamp" = 'by trigger' WHERE "id" = NEW."id"; END`,
  `CREATE TABLE "numbered" ("id" INTEGER PRIMARY KEY, "title" TEXT)`,
  `INSERT INTO "orders" ("id", "org", "code", "title", "big") VALUES ('a', 'one', 'A', 'first', 9007199254740993)`,
  `INSERT INTO "orders" ("id", "org", "code", "title") VALUES ('b', 'two', 'B', 'second')`,
];
const TABLES = ['orders', 'numbered', 'parent'];

interface Opened { client: Client; server?: HranaServer; close(): void }
interface Engine { name: string; open(): Promise<Opened> }

const enforcingForeignKeys = async (client: Client): Promise<Client> => {
  for (const sql of ['PRAGMA foreign_keys = ON', ...DDL]) await client.execute(sql);
  return client;
};

const FILE: Engine = {
  name: 'file',
  async open() {
    const dir = mkdtempSync(join(tmpdir(), 'os-44126-'));
    const client = await enforcingForeignKeys(createClient({ url: `file:${join(dir, 'db')}`, intMode: 'bigint', concurrency: 1 }));
    return { client, close() { client.close(); rmSync(dir, { recursive: true, force: true }); } };
  },
};

const HTTP: Engine = {
  name: 'http',
  async open() {
    const server = hranaServer();
    const client = await enforcingForeignKeys(createClient({ url: 'http://db.example.test', intMode: 'bigint', fetch: server.fetch }));
    return { client, server, close() { client.close(); server.close(); } };
  },
};

const SQLD = process.env.OS_TEST_SQLD_BIN;
let sqldPort = 0;
const sqld = (scheme: 'http' | 'ws'): Engine => ({
  name: `sqld ${scheme}`,
  async open() {
    const client = createClient({ url: `${scheme}://127.0.0.1:${sqldPort}`, intMode: 'bigint' });
    // One server, one database: each case starts from the same rows.
    await client.executeMultiple(TABLES.map((t) => `DROP TABLE IF EXISTS "${t}";`).join('\n'));
    await enforcingForeignKeys(client);
    return { client, close() { client.close(); } };
  },
});

const ENGINES = [FILE, HTTP, ...(SQLD ? [sqld('http'), sqld('ws')] : [])];

let sqldProcess: ChildProcess | undefined;
let sqldDir: string | undefined;
beforeAll(async () => {
  if (!SQLD) return;
  sqldDir = mkdtempSync(join(tmpdir(), 'os-44126-sqld-'));
  sqldPort = await new Promise<number>((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
  sqldProcess = spawn(SQLD, ['--http-listen-addr', `127.0.0.1:${sqldPort}`, '--db-path', join(sqldDir, 'db')], { stdio: 'ignore' });
  for (let i = 0; i < 100; i += 1) {
    const client = createClient({ url: `http://127.0.0.1:${sqldPort}` });
    try {
      await client.execute('SELECT 1');
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      client.close();
    }
  }
}, 60_000);
afterAll(() => {
  sqldProcess?.kill();
  if (sqldDir) rmSync(sqldDir, { recursive: true, force: true });
});

const open: Array<() => void> = [];
afterEach(() => { while (open.length) open.pop()!(); });

async function openOn(engine: Engine): Promise<Opened> {
  const opened = await engine.open();
  open.push(() => opened.close());
  return opened;
}

// ── The two arms ──────────────────────────────────────────────────────────────

/** The transport before #44126: a batch goes out as one `execute` per statement. */
function asTwoTrips(client: Client): Client {
  return {
    execute: (stmt: InStatement) => client.execute(stmt),
    async batch(stmts: InStatement[]) {
      const results: ResultSet[] = [];
      for (const stmt of stmts) results.push(await client.execute(stmt));
      return results;
    },
  } as unknown as Client;
}

function transportOver(client: Client): RemoteTransport {
  const transport = new RemoteTransport();
  // As the driver hands it over (#43784).
  transport.setClient(withExactIntegers(client));
  return transport;
}

/** A row as a list of cells: name, order, type and value all count. */
const cells = (row: Record<string, unknown> | null) =>
  row && Object.entries(row).map(([column, value]) => [column, value === null ? 'null' : typeof value, value]);

/** Everything a caller or a classifier can read of an error. */
function envelope(error: unknown) {
  const e = error as Error & { code?: unknown; status?: unknown; cause?: Error & { code?: unknown } };
  return {
    class: e.constructor.name, name: e.name, code: e.code, status: e.status, message: e.message, own: Object.keys(e),
    extended: [(e as { extendedCode?: unknown }).extendedCode, (e as { rawCode?: unknown }).rawCode],
    cause: e.cause && { class: e.cause.constructor.name, message: e.cause.message, code: e.cause.code, cause: String((e.cause as { cause?: unknown }).cause) },
  };
}

type Door = (t: RemoteTransport) => Promise<Record<string, unknown> | null>;

/** Run every door on one fresh database, in order; then read what is stored. */
async function outcomesOf(engine: Engine, arm: (client: Client) => Client, doors: Record<string, Door>) {
  const { client } = await openOn(engine);
  const transport = transportOver(arm(client));
  const outcomes: Record<string, unknown> = {};
  for (const [name, door] of Object.entries(doors)) {
    outcomes[name] = await door(transport).then(cells, envelope);
  }
  const stored: Record<string, unknown[]> = {};
  for (const table of TABLES) stored[table] = (await client.execute(`SELECT * FROM "${table}" ORDER BY "id"`)).rows.map((r) => ({ ...r }));
  return { outcomes, stored };
}

const asItIs = (client: Client) => client;
const inOrg = (org: string) => ({ sql: `"org" = ?`, args: [org] });

/** The doors that answer a row, or a miss. */
const ANSWERED: Record<string, Door> = {
  'create: every kind of cell': (t) => t.create('orders', {
    id: 'c', org: 'one', code: 'C', amount: 1.5, big: 9007199254740995n, paid: true, meta: { tags: ['x', 1], none: null }, parent_id: undefined,
    created_at: new Date('2026-01-02T03:04:05.000Z'),
  }),
  'create: defaults, a generated column and a trigger': (t) => t.create('orders', { id: 'd' }),
  'create: a numeric key': (t) => t.create('numbered', { id: 7, title: 'seven' }),
  'create: a numeric key given as text': (t) => t.create('numbered', { id: '8', title: 'eight' }),
  'create: a mapped table': (t) => t.create('ext_order', { _id: 'e', title: 'mapped' }, 'orders'),
  'update: a row': (t) => t.update('orders', 'a', { title: 'again', paid: false }),
  'update: a mapped table': (t) => t.update('ext_order', 'e', { amount: 2 }, 'orders'),
  'update: no such row': (t) => t.update('orders', 'nobody', { title: 'x' }),
  'update: outside the scope': (t) => t.update('orders', 'b', { title: 'x' }, 'orders', inOrg('one')),
  'update: out of its own scope': (t) => t.update('orders', 'd', { org: 'two' }, 'orders', { sql: `"org" IS NULL`, args: [] }),
  'update: the key itself': (t) => t.update('numbered', 8, { id: 9 }),
  'upsert: inserts': (t) => t.upsert('orders', { id: 'f', org: 'one', code: 'F' }),
  'upsert: merges on the key': (t) => t.upsert('orders', { id: 'f', title: 'merged' }),
  'upsert: merges on a business key, the id kept': (t) => t.upsert('orders', { id: 'not-f', code: 'F', amount: 3 }, ['code'], 'orders', ['id']),
  'upsert: DO NOTHING on a stored row': (t) => t.upsert('orders', { id: 'a' }),
  'upsert: DO NOTHING inserts': (t) => t.upsert('numbered', { id: 10 }),
  'upsert: an empty conflict key': (t) => t.upsert('orders', { id: 'g', code: null, title: 'keyless' }, ['code']),
  'upsert: fenced, inside': (t) => t.upsert('orders', { id: 'x', org: 'one', code: 'A', title: 'fenced' }, ['code'], 'orders', ['id'], { column: 'org', value: 'one' }),
  'upsert: fenced, DO NOTHING inside': (t) => t.upsert('orders', { id: 'x', org: 'one', code: 'A' }, ['code'], 'orders', ['id', 'org'], { column: 'org', value: 'one' }),
  'upsert: fenced off': (t) => t.upsert('orders', { id: 'x', org: 'one', code: 'B', title: 'stolen' }, ['code'], 'orders', ['id'], { column: 'org', value: 'one' }),
};

/** The doors that refuse. Nothing they do may stay behind. */
const REFUSED: Record<string, Door> = {
  'create: a duplicate value': (t) => t.create('orders', { id: 'n', code: 'A' }),
  'create: a duplicate key': (t) => t.create('orders', { id: 'a', code: 'N' }),
  'create: NOT NULL': (t) => t.create('orders', { id: 'n', title: null }),
  'create: no such table': (t) => t.create('nowhere', { id: 'n' }),
  'create: no such column': (t) => t.create('orders', { id: 'n', nope: 1 }),
  // Refused by the COMMIT and not by the statement.
  'create: a parent that does not exist': (t) => t.create('orders', { id: 'n', parent_id: 'gone' }),
  'update: a duplicate value': (t) => t.update('orders', 'a', { code: 'B' }),
  'update: NOT NULL': (t) => t.update('orders', 'a', { title: null }),
  'update: no such table': (t) => t.update('nowhere', 'a', { title: 'x' }),
  'update: no such column': (t) => t.update('orders', 'a', { nope: 1 }),
  'update: nothing to set': (t) => t.update('orders', 'a', {}),
  'upsert: a duplicate value beside the key': (t) => t.upsert('orders', { id: 'n', code: 'A' }),
  'upsert: a target no index backs': (t) => t.upsert('orders', { id: 'n', org: 'one', title: 'x' }, ['org']),
  // Refused by the client, before anything is sent.
  'create: a number SQL has no form for': (t) => t.create('orders', { id: 'n', amount: Number.NaN }),
};

// ── The pins ──────────────────────────────────────────────────────────────────

describe.each(ENGINES)('a remote row write over the $name client', (engine) => {
  it('is one batch of the write and its read-back, and no other trip', async () => {
    const { client, server } = await openOn(engine);
    const sent: Array<{ via: string; sql: string[]; mode?: string }> = [];
    const text = (stmt: InStatement) => (typeof stmt === 'string' ? stmt : stmt.sql).replace(/^(INSERT INTO|UPDATE|SELECT \* FROM) .*$/s, '$1');
    const transport = transportOver({
      execute: (stmt: InStatement) => { sent.push({ via: 'execute', sql: [text(stmt)] }); return client.execute(stmt); },
      batch: (stmts: InStatement[], mode: 'write') => { sent.push({ via: 'batch', sql: stmts.map(text), mode }); return client.batch(stmts, mode); },
    } as unknown as Client);

    for (const [name, door] of Object.entries(ANSWERED)) {
      sent.length = 0;
      const before = server?.requests() ?? 0;
      await door(transport);
      expect(sent, name).toEqual([{ via: 'batch', sql: [name.startsWith('update') ? 'UPDATE' : 'INSERT INTO', 'SELECT * FROM'], mode: 'write' }]);
      if (server) expect(server.requests() - before, `${name}: HTTP requests`).toBe(1);
    }
  });

  it('answers the stored row cell for cell, as the two trips did', async () => {
    const now = await outcomesOf(engine, asItIs, ANSWERED);
    const before = await outcomesOf(engine, asTwoTrips, ANSWERED);
    expect(now).toEqual(before);

    const { outcomes, stored } = now;
    expect(outcomes['create: every kind of cell']).toEqual([
      ['id', 'string', 'c'], ['org', 'string', 'one'], ['code', 'string', 'C'], ['title', 'string', 'untitled'],
      ['amount', 'number', 1.5], ['big', 'string', '9007199254740995'], ['paid', 'number', 1], ['meta', 'string', '{"tags":["x",1],"none":null}'],
      ['shout', 'string', 'UNTITLED'], ['stamp', 'string', 'by trigger'], ['parent_id', 'null', null], ['created_at', 'string', '2026-01-02T03:04:05.000Z'],
    ]);
    const answer = (name: string) => outcomes[name] && Object.fromEntries((outcomes[name] as Array<[string, string, unknown]>).map(([c, , v]) => [c, v]));
    expect(answer('create: defaults, a generated column and a trigger')).toMatchObject({ title: 'untitled', shout: 'UNTITLED', stamp: 'by trigger', created_at: 'then' });
    expect(answer('create: a numeric key given as text')).toEqual({ id: 8, title: 'eight' });
    expect(answer('update: a row')).toMatchObject({ id: 'a', title: 'again', big: '9007199254740993', paid: 0 });
    for (const miss of ['update: no such row', 'update: outside the scope', 'update: out of its own scope', 'update: the key itself', 'upsert: fenced off']) {
      expect(outcomes[miss], miss).toBeNull();
    }
    expect(answer('upsert: merges on a business key, the id kept')).toMatchObject({ id: 'f', title: 'merged', amount: 3 });
    expect(answer('upsert: DO NOTHING on a stored row')).toMatchObject({ id: 'a', title: 'again' });
    expect(answer('upsert: an empty conflict key')).toMatchObject({ id: 'g', title: 'keyless' });
    expect(answer('upsert: fenced, inside')).toMatchObject({ id: 'a', title: 'fenced' });
    const byId = Object.fromEntries((stored.orders as Array<{ id: string }>).map((r) => [r.id, r]));
    // The two misses that did write, or did not.
    expect(byId.d).toMatchObject({ org: 'two' });
    expect(byId.b).toMatchObject({ org: 'two', title: 'second' });
  });

  it('refuses with the error the statement gives on its own, and leaves nothing behind', async () => {
    const now = await outcomesOf(engine, asItIs, REFUSED);
    const before = await outcomesOf(engine, asTwoTrips, REFUSED);
    expect(now).toEqual(before);

    const untouched = await outcomesOf(engine, asItIs, {});
    expect(now.stored).toEqual(untouched.stored);
    const { outcomes } = now;
    const duplicate = outcomes['create: a duplicate value'] as ReturnType<typeof envelope>;
    expect(duplicate).toMatchObject({ class: 'LibsqlError', name: 'LibsqlError', own: ['code', 'extendedCode', 'rawCode', 'name'] });
    // The code once, not twice.
    expect(duplicate.message).toMatch(/^SQLITE_CONSTRAINT: (SQLite error: )?UNIQUE constraint failed: orders\.code$/);
    expect(outcomes['upsert: a target no index backs']).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    for (const [name, outcome] of Object.entries(outcomes)) expect(outcome, name).toHaveProperty('message');
  });

  it('gives each of several writers its own row, whoever writes the row next', async () => {
    const { client } = await openOn(engine);
    const transport = transportOver(client);
    const titles = Array.from({ length: 12 }, (_, i) => `writer ${i}`);
    const answers = await Promise.all(titles.map((title) => transport.update('orders', 'a', { title })));
    expect(answers.map((row) => row?.title)).toEqual(titles);

    const created = await Promise.all(titles.map((title, i) => transport.create('orders', { id: `w${i}`, code: `W${i % 6}`, title }).then((row) => row.title, () => 'refused')));
    expect(created.filter((t) => t !== 'refused')).toHaveLength(6);
    expect((await client.execute(`SELECT count(*) AS n FROM "orders" WHERE "code" LIKE 'W%'`)).rows[0]!.n).toBe(6n);
  });
});

describe('a remote row write whose trip is lost', () => {
  it.each(['request', 'answer'] as const)('%s lost: the same error as before, and the row is stored only if it arrived', async (what) => {
    for (const arm of [asItIs, asTwoTrips]) {
      const { client, server } = await openOn(HTTP);
      const transport = transportOver(arm(client));
      // What the driver's own window answers (`fetchBoundedBy`), and what a cut connection gives.
      for (const [id, error] of [['timed-out', Object.assign(new Error('out of time'), { code: 'TIMEOUT', status: 504 })], ['cut', new TypeError('fetch failed')]] as const) {
        server!.lose(what, error);
        const before = server!.requests();
        await expect(transport.create('orders', { id })).rejects.toBe(error);
        expect(server!.requests() - before, 'nothing is sent again').toBe(1);
        expect((await client.execute({ sql: 'SELECT 1 FROM "orders" WHERE "id" = ?', args: [id] })).rows).toHaveLength(what === 'answer' ? 1 : 0);
      }
    }
  });
});

describe('the driver over the real clients', () => {
  const CASE = {
    name: 'crm_case',
    fields: { case_number: { type: 'autonumber', format: 'CASE-{0000}', unique: true }, email: { type: 'email', unique: true }, title: { type: 'text' }, open: { type: 'boolean' }, tags: { type: 'json' } },
  };

  it.each([FILE, HTTP])('$name: re-seeds a record number that a duplicate proves stale (#5495), and hands on any other duplicate', async (engine) => {
    const { client } = await openOn(engine);
    const driver = new TursoDriver({ url: 'libsql://write-trips.example.turso.io', client });
    await driver.connect();
    try {
      await driver.syncSchemasBatch([{ object: 'crm_case', schema: CASE }]);
      expect(await driver.create('crm_case', { title: 'one', open: true, tags: ['a'] })).toMatchObject({ case_number: 'CASE-0001', open: true, tags: ['a'] });
      await client.execute(`INSERT INTO "crm_case" ("id", "case_number", "email") VALUES ('seeded', 'CASE-0002', 'a@example.test')`);
      expect(await driver.create('crm_case', { title: 'two' })).toMatchObject({ case_number: 'CASE-0003', title: 'two' });
      await expect(driver.create('crm_case', { email: 'a@example.test' })).rejects.toMatchObject({ name: 'LibsqlError', code: 'SQLITE_CONSTRAINT' });
      expect(await driver.count('crm_case')).toBe(3);
    } finally {
      await driver.disconnect();
    }
  });
});

describe('asSingleStatementError', () => {
  it('hands back every error the client did not wrap', () => {
    for (const error of [new Error('SQLITE_BUSY: SQLITE_BUSY: x'), new TypeError('fetch failed'), 'text', undefined, { statementIndex: 0, name: 'LibsqlBatchError' }]) {
      expect(asSingleStatementError(error)).toBe(error);
    }
  });

  it('gives an error of the class `execute` throws, from the copy of the package that threw', async () => {
    const { client } = await openOn(FILE);
    const caught = (run: Promise<unknown>) => run.then(() => undefined, (e: unknown) => e as Error);
    const wrapped = (await caught(client.batch([`INSERT INTO "orders" ("id") VALUES ('a')`], 'write')))!;
    const alone = (await caught(client.execute(`INSERT INTO "orders" ("id") VALUES ('a')`)))!;
    const given = asSingleStatementError(wrapped) as Error;

    // The control: the installed client does wrap it, with the code twice.
    expect(envelope(wrapped)).toMatchObject({ name: 'LibsqlBatchError', message: `SQLITE_CONSTRAINT: ${alone.message}` });
    expect(given).not.toHaveProperty('statementIndex');
    expect(Object.getPrototypeOf(given)).toBe(Object.getPrototypeOf(alone));
    expect(envelope(given)).toEqual(envelope(alone));
  });
});
