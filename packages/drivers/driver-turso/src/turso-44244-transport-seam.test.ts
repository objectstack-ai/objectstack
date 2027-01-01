// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] Every remote statement a data door causes is sent through the
 * transport `TursoDriver.transportFor` answers, and through no other.
 *
 * Today that answer is always the root transport, so a door that skipped the
 * seam would store the same rows and no other test would notice. It matters
 * once a transaction handle has a transport of its own: a statement sent past
 * the seam would then run outside the caller's transaction, and stay stored
 * after its rollback.
 *
 * Two halves:
 *
 * 1. **The statements.** The seam is replaced by one that answers a second
 *    transport for one handle and the root for anything else. Each door is
 *    called with that handle, on a real SQLite database, and no statement may
 *    reach the root: neither the door's own, nor the ones the driver sends for
 *    it (key column types, the record-number counter, its collision probe and
 *    its re-seed). A handle that is dropped on the way shows up here too.
 * 2. **The source.** Which members reach the root transport or its client
 *    directly is a closed list, and every member that asks the seam is driven
 *    by half 1. So a new door is red until it uses the seam AND has a row here.
 */

import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { RemoteTransport } from './remote-transport.js';
import { TursoDriver } from './turso-driver.js';
import { asLibsqlClient, makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

// ── Half 1: the statements ───────────────────────────────────────────────────

type Statement = string | { sql: string };
interface Wire {
  sendStatement(statement: Statement): Promise<unknown>;
  sendBatch(statements: Statement[], mode: 'read' | 'write'): Promise<unknown>;
}
interface SeamHost {
  remoteTransport: RemoteTransport;
  transportFor(options: { transaction?: unknown } | undefined, door?: string): RemoteTransport;
}

/** The one handle the replaced seam knows. */
const HANDLE = { unit: '44244' };
const OPTIONS = { transaction: HANDLE, bypassTenantAudit: true };

const text = { type: 'text' };
/** `code` is numbered; its unique key is the object's own index, so a taken number is refused by the write. */
const TICKET = {
  name: 'ticket',
  fields: { id: text, title: text, qty: { type: 'integer' }, code: { type: 'autonumber', format: 'T-{0000}' } },
  indexes: [{ fields: ['code'], unique: true }],
};
/** `code` is declared unique itself, so inside a transaction the number is looked up before the write. */
const INVOICE = {
  name: 'invoice',
  fields: { id: text, title: text, code: { type: 'autonumber', format: 'I-{0000}', unique: true } },
};
/** An external table keyed by an integer: a text such as `1.0` makes the driver read the key's column type. */
const NUMBERS = { name: 'ext_numbers', external: { remoteName: 'numbers' }, fields: { id: text, title: text } };

const open: TursoDriver[] = [];
afterEach(async () => {
  for (const driver of open.splice(0)) await driver.disconnect();
});

interface Bench {
  driver: TursoDriver;
  stub: LibsqlSqliteStub;
  /** Statements sent through the transport the seam answered for {@link HANDLE}. */
  seam: string[];
  /** Statements sent through the root transport, or straight through its client. */
  root: string[];
}

async function bench(): Promise<Bench> {
  const stub = makeLibsqlSqliteStub();
  const driver = new TursoDriver({ url: 'libsql://seam.turso.io', client: asLibsqlClient(stub) });
  await driver.connect();
  open.push(driver);
  await driver.initObjects([TICKET, INVOICE, { name: 'warm', fields: { id: text, code: { type: 'autonumber', format: 'W-{0}' } } }] as never);
  stub.raw.prepare('CREATE TABLE numbers (id BIGINT PRIMARY KEY, title TEXT)').run();
  driver.registerExternalObject(NUMBERS as never);
  // The counters' table is ensured once per process, on the root connection.
  await driver.create('warm', { id: 'w' }, { bypassTenantAudit: true });
  stub.raw.prepare(`INSERT INTO ticket (id, title, qty, code) VALUES ('t1', 'a', 1, 'T-0001'), ('t2', 'b', 2, 'T-0002')`).run();

  const seam: string[] = [];
  const root: string[] = [];
  const note = (log: string[], statements: Statement[]) =>
    log.push(...statements.map((statement) => (typeof statement === 'string' ? statement : statement.sql)));

  // Everything the client is asked for, less what came through the seam, is the root's.
  let throughSeam = false;
  for (const member of ['execute', 'batch'] as const) {
    const send = stub[member].bind(stub) as (arg: never) => Promise<never>;
    stub[member] = ((arg: Statement | Statement[]) => {
      note(throughSeam ? seam : root, Array.isArray(arg) ? arg : [arg]);
      return send(arg as never);
    }) as never;
  }

  const host = driver as unknown as SeamHost;
  const rootTransport = host.remoteTransport;
  const wire = RemoteTransport.prototype as unknown as Wire;
  // The client is called before the first `await`, so the mark covers exactly one request.
  const marked = <T>(send: () => Promise<T>): Promise<T> => {
    throughSeam = true;
    try {
      return send();
    } finally {
      throughSeam = false;
    }
  };
  const view = Object.create(rootTransport) as Wire;
  view.sendStatement = (statement) => marked(() => wire.sendStatement.call(rootTransport, statement));
  view.sendBatch = (statements, mode) => marked(() => wire.sendBatch.call(rootTransport, statements, mode));
  host.transportFor = (options) => (options?.transaction === HANDLE ? (view as unknown as RemoteTransport) : rootTransport);
  return { driver, stub, seam, root };
}

type Call = (driver: TursoDriver, id: string) => Promise<unknown>;

/** One row per member that asks the seam as a door: its call on `object`, by the key `id`. */
const DOORS: Record<string, (object: string) => Call> = {
  find: (o) => (d, id) => d.find(o, { where: { id } }, OPTIONS),
  findOne: (o) => (d, id) => d.findOne(o, { where: { id } }, OPTIONS),
  count: (o) => (d, id) => d.count(o, { where: { id } }, OPTIONS),
  distinct: (o) => (d, id) => d.distinct(o, 'title', { id }, OPTIONS),
  aggregate: (o) => (d, id) =>
    d.aggregate(o, { where: { id }, aggregations: [{ function: 'count', alias: 'n' }] } as never, OPTIONS),
  create: (o) => (d, id) => d.create(o, { id, title: 'new' }, OPTIONS),
  upsert: (o) => (d, id) => d.upsert(o, { id, title: 'new' }, undefined, OPTIONS),
  update: (o) => (d, id) => d.update(o, id, { title: 'new' }, OPTIONS),
  incrementById: (o) => (d, id) => d.incrementById(o, id, { increment: { qty: { by: 1 } } }, OPTIONS),
  delete: (o) => (d, id) => d.delete(o, id, OPTIONS),
  updateMany: (o) => (d, id) => d.updateMany(o, { where: { id } }, { title: 'new' }, OPTIONS),
  deleteMany: (o) => (d, id) => d.deleteMany(o, { where: { id } }, OPTIONS),
  bulkCreate: (o) => (d, id) => d.bulkCreate(o, [{ id, title: 'new' }, { id: `${id}0`, title: 'new' }], OPTIONS),
  bulkUpdate: (o) => (d, id) => d.bulkUpdate(o, [{ id, data: { title: 'new' } }], OPTIONS),
  bulkDelete: (o) => (d, id) => d.bulkDelete(o, [id], OPTIONS),
};
const OBJECTLESS_DOORS: Record<string, Call> = {
  execute: (d) => d.execute('SELECT 1', [], OPTIONS),
  listPhysicalColumns: (d) => d.listPhysicalColumns('ticket', OPTIONS),
  databaseMakesKey: (d) => d.databaseMakesKey('ext_numbers', OPTIONS),
  makeKeys: (d) => d.makeKeys('ext_numbers', 1, OPTIONS),
};
const NEW_ROW = new Set(['create', 'upsert', 'bulkCreate']);

const COUNTER = /_objectstack_sequences/;

describe('[#44244] a remote data door sends every statement through the seam', () => {
  it.each(Object.keys(DOORS))('%s: its own statement, and the read of a key column type', async (door) => {
    const { driver, seam, root } = await bench();
    await DOORS[door]!('ticket')(driver, NEW_ROW.has(door) ? 't9' : 't1');
    expect(seam.length).toBeGreaterThan(0);
    // The key's column type is read first, and `1.0` is then refused.
    await expect(DOORS[door]!('ext_numbers')(driver, '1.0')).rejects.toThrow();
    expect(seam[seam.length - 1]).toMatch(/pragma_table_info/i);
    expect(root).toEqual([]);
  });

  it.each(Object.keys(OBJECTLESS_DOORS))('%s: its own statement', async (door) => {
    const { driver, seam, root } = await bench();
    await OBJECTLESS_DOORS[door]!(driver, '');
    expect(seam).toHaveLength(1);
    expect(root).toEqual([]);
  });

  it('getNextSequenceValue: a counter that starts from the stored rows', async () => {
    const { driver, seam, root } = await bench();
    expect(await driver.create('ticket', { id: 't3' }, OPTIONS)).toMatchObject({ code: 'T-0003' });
    // The bump that finds no counter, the read of the stored numbers, the first value; then the row.
    expect(seam.slice(0, 3)).toEqual([
      expect.stringMatching(/^UPDATE "_objectstack_sequences"/),
      expect.stringMatching(/^SELECT "code" FROM "ticket" .*LIKE/),
      expect.stringMatching(/^INSERT INTO "_objectstack_sequences"/),
    ]);
    expect(root).toEqual([]);
  });

  it('resyncSequenceToDataMax: a write refused on a taken number moves the counter and tries again', async () => {
    const { driver, stub, seam, root } = await bench();
    await driver.create('ticket', { id: 't3' }, OPTIONS);
    stub.raw.prepare(`INSERT INTO ticket (id, code) VALUES ('seed', 'T-0004')`).run();
    seam.length = 0;
    expect(await driver.create('ticket', { id: 't5' }, OPTIONS)).toMatchObject({ code: 'T-0005' });
    expect(seam.filter((sql) => COUNTER.test(sql))).toEqual([
      expect.stringContaining('"last_value" + 1'),
      expect.stringContaining('"last_value" < ?'),
      expect.stringContaining('"last_value" + 1'),
    ]);
    expect(root).toEqual([]);
  });

  it('autoNumberValueExists: a number looked up before the write', async () => {
    const { driver, stub, seam, root } = await bench();
    await driver.create('invoice', { id: 'i1' }, OPTIONS);
    stub.raw.prepare(`INSERT INTO invoice (id, code) VALUES ('seed', 'I-0002')`).run();
    seam.length = 0;
    expect(await driver.create('invoice', { id: 'i3' }, OPTIONS)).toMatchObject({ code: 'I-0003' });
    expect(seam).toContainEqual(expect.stringMatching(/^SELECT "code" FROM "invoice" WHERE "code" = \? LIMIT 1$/));
    expect(root).toEqual([]);
  });

  it('issueAutonumbers, the inherited door, brings its handle to the same counter', async () => {
    const { driver, seam, root } = await bench();
    const row: Record<string, unknown> = { id: 'i1' };
    await driver.issueAutonumbers('invoice', [row], OPTIONS);
    expect(row.code).toBe('I-0001');
    expect(seam.length).toBeGreaterThan(0);
    expect(root).toEqual([]);
  });

  it('counter-check: without the handle the same calls are seen at the root', async () => {
    const { driver, seam, root } = await bench();
    await driver.create('ticket', { id: 't3' }, { bypassTenantAudit: true });
    expect(seam).toEqual([]);
    expect(root.length).toBeGreaterThan(0);
  });
});

// ── Half 2: the source ───────────────────────────────────────────────────────

/**
 * The members that use the root transport or its client directly (the catalog
 * reads run on it too), on purpose: construction and lifecycle, schema, catalog
 * and migration work, and the seam.
 * ⛔ A member that reads or writes an object's rows does not belong here.
 */
const ROOT_MEMBERS = [
  // The seam itself, the opening of a short transaction, and the one statement of
  // a data door that stays on the root.
  'transportFor', 'beginShortTransaction', 'ensureRemoteSequencesTable', 'lookForWriteReceipts',
  // Construction and lifecycle.
  'constructor', 'connect', 'disconnect', 'checkHealth', 'remoteClientForTransport', 'getLibsqlClient', 'getRemoteTransport',
  'sync', 'isSyncEnabled',
  // Schema doors.
  'initObjects', 'syncSchema', 'syncSchemasBatch', 'dropTable', 'getSchemaSyncStats', 'reclaimSpace', 'planDeclaredRenames',
  // The catalog, drift and migrations.
  'remoteCatalogRead', 'remoteCatalogBatch', 'readRemoteCatalog', 'remoteLiveColumns', 'remoteLiveIndexes',
  'probeNullSafeUniqueDuplicates', 'applyRemoteColumnDriftOp', 'applyRemoteIndexDriftOp', 'applyRemoteRelaxNotNull',
  // The boot's value rewrites.
  'backfillRemoteCanonicalTemporal', 'backfillRemoteCodecResidue', 'proveRemoteBooleanColumnsClean',
];

/** Members reached through the doors above, each with a case of its own there. */
const OWN_STATEMENTS = ['autoNumberValueExists', 'getNextSequenceValue', 'resyncSequenceToDataMax'];

describe('[#44244] which members of TursoDriver reach a transport', () => {
  const source = readFileSync(new URL('./turso-driver.ts', import.meta.url), 'utf8');
  const file = ts.createSourceFile('turso-driver.ts', source, ts.ScriptTarget.Latest, true);
  const driverClass = file.statements.find((s): s is ts.ClassDeclaration => ts.isClassDeclaration(s) && s.name?.text === 'TursoDriver')!;

  /** The members of the class whose body reads one of `names` off any receiver. */
  const membersReading = (...names: string[]): string[] => {
    const found = new Set<string>();
    for (const member of driverClass.members) {
      const visit = (node: ts.Node): void => {
        if (ts.isPropertyAccessExpression(node) && names.includes(node.name.text)) {
          found.add(ts.isConstructorDeclaration(member) ? 'constructor' : member.name!.getText(file));
        }
        ts.forEachChild(node, visit);
      };
      visit(member);
    }
    return [...found].sort();
  };

  it('the root transport and its client are used by the listed members only', () => {
    expect(
      membersReading('remoteTransport', 'getRemoteTransport', 'libsqlClient', 'getLibsqlClient', 'remoteCatalogRead', 'remoteCatalogBatch'),
    ).toEqual([...ROOT_MEMBERS].sort());
  });

  it('every member that asks the seam is driven above', () => {
    expect(membersReading('transportFor')).toEqual([...Object.keys(DOORS), ...Object.keys(OBJECTLESS_DOORS), ...OWN_STATEMENTS].sort());
  });
});
