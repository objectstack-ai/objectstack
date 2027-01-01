// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// What one metadata save asks of a remote database: every statement of a draft
// save and of a publish, in order, with the function that sent it.
//
// ## Why
//
// A save in Setup or Studio is two requests, `PUT /meta/:type/:name?mode=draft`
// and `POST /meta/:type/:name/publish`. On a hosted environment every statement
// is a network round trip, so the time of a save is the number of ROUNDS it
// waits for one after another. This file records them, and holds each of the
// four requests to an upper bound (`MOST_ROUNDS`).
//
// ## What is recorded
//
// The kernel is composed as a hosted environment's is: one remote libSQL
// database, the always-on services, and the plugins that watch writes (security,
// sharing, audit, automation, messaging). The recorder sits at the
// `@libsql/client` seam of the remote transport: an `execute` is one statement,
// a `batch` is one statement whatever it holds. Each answer waits `LATENCY_MS`,
// so statements that the code sends together do overlap here as they do over a
// network.
//
// A statement's ROUND is one more than the deepest round that had ended when it
// was sent. Statements sent together share a round, so the number of rounds is
// the length of the longest chain of waits.
//
// ## When a bound is passed
//
// The printed table names the round that is new and the function that sent it.
// Send that read together with one that waits already, or leave it out. Raise a
// bound only for a wait the save cannot do without, and lower it when a change
// takes rounds away. The bounds are the numbers read here, with no margin. A
// slow runner does not move them, because a round is counted from the order of
// the waits and not from their length. A memory that ends by the clock can: the
// request that meets its end reads again. The settings service remembers for two
// seconds that no home currency is recorded, so one draft save here is sent when
// that has ended, in every run and not by luck, and it is held to the same bound.
//
// ## How to read the list
//
// The run prints one table per request, with what each group of statements costs.
// `OS_STORE_ROUNDS_OUT=<directory>` writes the same list as JSON, with the whole
// stack of every statement. `OS_STORE_ROUNDS_SCHEDULED_FLOWS=<n>` boots an app
// with that many scheduled flows, which a publish arms again.
//
// "In the block" is `SysMetadataRepository.withTxn`: a transaction where the
// driver has one. The remote face of `TursoDriver` has none, so a hosted
// environment runs the block with no BEGIN and no rollback.

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext, afterBootSettled } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { MetadataPlugin } from '@objectstack/metadata';
import { createMetadataProtocolPlugin } from '@objectstack/metadata-protocol';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { EmailServicePlugin } from '@objectstack/plugin-email';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { AppPlugin, DefaultDatasourcePlugin, createDispatcherPlugin, createRestApiPlugin } from '@objectstack/runtime';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import { AutomationServicePlugin } from '@objectstack/service-automation';
import { createPrebuiltDriverFactory } from '@objectstack/service-datasource';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { ApiTriggerPlugin } from '@objectstack/trigger-api';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { ScheduleTriggerPlugin, TimeRelativeTriggerPlugin } from '@objectstack/trigger-schedule';
import { HonoServerPlugin } from '../../../plugins/plugin-hono-server/src/index.js';
import { CacheServicePlugin } from '../../../services/service-cache/src/index.js';
import { I18nServicePlugin } from '../../../services/service-i18n/src/index.js';
import { JobServicePlugin } from '../../../services/service-job/src/index.js';
import { PackageServicePlugin } from '../../../services/service-package/src/index.js';
import { QueueServicePlugin } from '../../../services/service-queue/src/index.js';
import { LocalCryptoProvider, SettingsServicePlugin } from '../../../services/service-settings/src/index.js';
import { HOME_CURRENCY_RECORD_NAMESPACE, NONE_REMEMBERED_MS } from '../../../services/service-settings/src/localization-currency-record.js';

const ENVIRONMENT_ID = 'env_store_rounds';
const PACKAGE_ID = 'com.example.rounds';
const ORIGIN = 'http://localhost:3000';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const SCHEDULED_FLOWS = Number(process.env.OS_STORE_ROUNDS_SCHEDULED_FLOWS ?? 0);
/** What each answer waits. Long enough that statements sent together overlap. */
const LATENCY_MS = 4;

/**
 * The rounds one request may wait for. A kernel's first draft also reads what the
 * process keeps afterwards (the overlay indexes, the caller's grants).
 *
 * [#47837] The publish of an edit updates the live `sys_metadata` row by id, and
 * that row is read again right before the statement: the after hooks (the audit
 * trail) get as `previous` the row it replaced. A remote database holds no lock.
 */
const MOST_ROUNDS = {
  'first draft of the kernel': 16,
  'new draft': 11,
  'new publish': 14,
  'edit draft': 11,
  'edit publish': 16,
} as const;

type Statement = string | { sql: string; args?: unknown[] };

interface Frame { fn: string; file: string; line: number }
interface Sent {
  seq: number;
  sql: string[];
  /** What a lone statement binds, long values cut: two reads of one shape are one read only when these are equal. */
  args: string;
  /** Characters of the rows answered. */
  answered: number;
  start: number;
  end: number;
  afterResponse: boolean;
  frames: Frame[];
}
interface Recording { sent: Sent[]; responded: boolean }

/** The request a statement belongs to: it follows the request's own async context, and nothing else does. */
const request = new AsyncLocalStorage<Recording>();

const sqlOf = (statement: Statement) => (typeof statement === 'string' ? statement : statement.sql).replace(/\s+/g, ' ').trim();

const argsOf = (statements: Statement[]) =>
  statements.length !== 1 || typeof statements[0] === 'string'
    ? ''
    : JSON.stringify((statements[0]!.args ?? []).map((a) => (typeof a === 'string' && a.length > 60 ? `${a.slice(0, 60)}...` : a)));

/** A SQLite file behind the `@libsql/client` members the remote transport calls. */
function recordingClient(file: string) {
  const db = new DatabaseSync(file);
  let tick = 0;
  const run = (statement: Statement) => {
    const args = typeof statement === 'string' ? [] : [...(statement.args ?? [])];
    const prepared = db.prepare(typeof statement === 'string' ? statement : statement.sql);
    const bound = args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)) as SQLInputValue[];
    const columns = prepared.columns().map((c) => String(c.name));
    if (columns.length > 0) return { rows: prepared.all(...bound), columns, rowsAffected: 0 };
    return { rows: [], columns, rowsAffected: Number(prepared.run(...bound).changes) };
  };
  const send = async <T>(statements: Statement[], answer: () => T): Promise<T> => {
    const recording = request.getStore();
    if (!recording) return answer();
    const entry: Sent = {
      seq: recording.sent.length + 1,
      sql: statements.map(sqlOf),
      args: argsOf(statements),
      answered: 0,
      start: ++tick,
      end: Infinity,
      afterResponse: recording.responded,
      frames: framesOf(new Error().stack ?? ''),
    };
    recording.sent.push(entry);
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
    try {
      const answered = answer();
      entry.answered = JSON.stringify(answered).length;
      return answered;
    } finally {
      entry.end = ++tick;
    }
  };
  const client = {
    execute: (statement: Statement) => send([statement], () => run(statement)),
    batch: (statements: Statement[]) =>
      send(statements, () => {
        db.exec('BEGIN');
        try {
          const results = statements.map(run);
          db.exec('COMMIT');
          return results;
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }),
    close() { if (db.isOpen) db.close(); },
  };
  return client;
}

// ── Stacks ─────────────────────────────────────────────────────────────────
// The suite runs the platform from one bundle (`platform-bundle.mjs`), so a
// frame names a chunk. Its source map gives the package's own file and line.
const maps = new Map<string, SourceMap | undefined>();
function framesOf(stack: string): Frame[] {
  const frames: Frame[] = [];
  for (const line of stack.split('\n').slice(1)) {
    const m = /^\s*at (?:async )?(?:(.*?) \()?(?:file:\/\/)?(\/[^():]+):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    let [, fn = '(anonymous)', file, row] = m as unknown as [string, string | undefined, string, string];
    let at = Number(row);
    if (!maps.has(file)) {
      const map = `${file}.map`;
      maps.set(file, existsSync(map) ? new SourceMap(JSON.parse(readFileSync(map, 'utf8'))) : undefined);
    }
    const found = maps.get(file)?.findEntry(at - 1, Number(m[4]) - 1) as { originalSource?: string; originalLine?: number } | undefined;
    if (found?.originalSource) {
      file = found.originalSource;
      at = (found.originalLine ?? 0) + 1;
    }
    file = file.replace(/^(?:\.\.\/)+/, '').replace(/^.*?(?=packages\/)/, '');
    frames.push({ fn: fn.replace(/^(?:new )?_?(?=[A-Z])/, ''), file, line: at });
  }
  return frames;
}

/** The layers every statement passes through: the senders are the frames above them. */
const PLUMBING = /drivers\/driver-|store-rounds-44844|objectql\/src\/(?:engine-|summary-batch)[^/]*\.ts$|core\/src\/hook-dispatch|node:internal|node_modules/;
const sendersOf = (frames: Frame[]) =>
  frames.filter((f, i) => !PLUMBING.test(f.file) && !(f.fn === 'Object.fn' && /engine-middleware/.test(frames[i + 1]?.file ?? '')));
/** `SysMetadataRepository.withTxn` opens its block through this one function. */
const insideBlock = (frames: Frame[]) => frames.some((f) => f.fn === 'retireOverlayCacheOnRollback');

/**
 * What a statement is for: the first row that one of its frames, or its SQL, matches.
 * A statement no stack explains (a promise somebody else awaits) falls to the SQL half.
 */
const GROUPS: ReadonlyArray<readonly [group: string, frame: RegExp | undefined, sql?: RegExp]> = [
  ['audit and activity rows', /^(?:Object\.)?writeAudit\b/],
  ['who is asking (grants, organization)', /resolveUserAuthzGrants|readRequestSession|findOneRow/],
  ['settings', /SettingsService\./],
  ['protection audit row (sys_metadata_audit)', /recordMetadataAudit/],
  ['consumer: schema sync', /syncRegisteredSchemas/],
  ['consumer: hooks', /resyncAuthoredHooks/],
  ['consumer: actions', /resyncAuthoredActions/],
  ['consumer: flows', /resyncFlowsFromProtocol|loadCredentialIndex/],
  ['consumer: connectors', /reconcileDeclaredConnectors|materializeDeclaredConnectors/],
  ['consumer: translations', /readAuthoredTranslationLayer/],
  ['consumer: scheduled jobs', /DbJobAdapter\./, /"sys_job/],
  ['authoring judges', /assertRuntimeAuthoringRules/],
  ['history counters', /newestHistoryNumber/],
  ['history row', /appendHistoryRow/],
  ['first write of the process: overlay indexes', undefined, /idx_sys_metadata_overlay/],
  ['lock, address and conflict reads', undefined, /^SELECT .* FROM "sys_metadata" WHERE "type" = \? AND "name" = \?/],
  ['the item\'s own rows (sys_metadata)', undefined, /"sys_metadata"/],
];
const groupOf = (frames: Frame[], sql: string[]) =>
  GROUPS.find(([, frame, text]) => (frame && frames.some((f) => frame.test(f.fn))) || (text && text.test(sql[0]!)))?.[0] ?? 'other';

// ── The list ───────────────────────────────────────────────────────────────

interface Row {
  seq: number;
  round: number;
  kind: 'read' | 'write' | 'batch';
  objects: string[];
  group: string;
  inBlock: boolean;
  together: boolean;
  afterResponse: boolean;
  /** The function that sent it and its callers, nearest first. */
  senders: string[];
  sql: string[];
  args: string;
  answered: number;
  frames: Frame[];
}

const objectsOf = (sql: string) =>
  [...new Set([...sql.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/gi)].map((m) => m[1]!).filter((t) => t !== 'SET'))];

function listOf(sent: Sent[]): Row[] {
  const depth = new Map<Sent, number>();
  return sent.map((s) => {
    const before = sent.filter((o) => o.end < s.start).map((o) => depth.get(o) ?? 0);
    const round = 1 + Math.max(0, ...before);
    depth.set(s, round);
    return {
      seq: s.seq,
      round,
      kind: s.sql.length > 1 ? 'batch' : /^(?:SELECT|WITH|PRAGMA)\b/i.test(s.sql[0]!) ? 'read' : 'write',
      objects: [...new Set(s.sql.flatMap(objectsOf))],
      group: groupOf(s.frames, s.sql),
      inBlock: insideBlock(s.frames),
      together: sent.some((o) => o !== s && o.start < s.end && s.start < o.end),
      afterResponse: s.afterResponse,
      senders: sendersOf(s.frames).map((f) => `${f.fn} (${f.file}:${f.line})`),
      sql: s.sql,
      args: s.args,
      answered: s.answered,
      frames: s.frames,
    };
  });
}

const roundsOf = (rows: Row[]) => Math.max(0, ...rows.filter((r) => !r.afterResponse).map((r) => r.round));

function print(name: string, rows: Row[]) {
  const waited = rows.filter((r) => !r.afterResponse);
  const lines = rows.map((r) =>
    [
      String(r.seq).padStart(4), `r${r.round}`.padEnd(5), r.kind.padEnd(5),
      `${r.inBlock ? 'bl' : '  '}${r.together ? ' ||' : '   '}${r.afterResponse ? ' after' : ''}`.padEnd(6),
      (r.objects.length > 3 ? `${r.sql.length} statements` : r.objects.join('+')).padEnd(26), r.group.padEnd(36), r.senders[0] ?? '(no stack)',
    ].join(' '));
  const groups = [...new Set(waited.map((r) => r.group))].map((group) => {
    const of = waited.filter((r) => r.group === group);
    return `  ${group.padEnd(44)} ${String(new Set(of.map((r) => r.round)).size).padStart(3)} rounds ${String(of.length).padStart(4)} statements ${String(of.reduce((n, r) => n + r.answered, 0)).padStart(8)} chars read`;
  });
  console.log(`\n[store rounds] ${name}: ${waited.length} statements in ${roundsOf(rows)} rounds, ${rows.length - waited.length} after the answer\n${groups.join('\n')}\n${lines.join('\n')}`);
}

/** An installed app whose only content is `count` flows that run once a year. */
const scheduledApp = (count: number) => ({
  manifest: { id: 'com.example.scheduled', name: 'Scheduled', version: '1.0.0', type: 'app' },
  flows: Array.from({ length: count }, (_, i) => ({
    name: `scheduled_${i + 1}`,
    label: `Scheduled ${i + 1}`,
    type: 'schedule',
    status: 'active',
    runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Once a year', config: { schedule: { type: 'cron', expression: '0 0 1 1 *' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  })),
});

// ── The kernel ─────────────────────────────────────────────────────────────

describe('the store rounds of a metadata save on a hosted environment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'os-store-rounds-'));
  const file = join(dir, 'remote.db');
  let stop: (() => Promise<void>) | undefined;
  let token = '';
  const secretKey = randomBytes(32);
  const lists: Record<string, Row[]> = {};
  const env = { NODE_ENV: process.env.NODE_ENV, OS_HOME: process.env.OS_HOME };
  const stackLimit = Error.stackTraceLimit;

  type App = { request(input: string, init?: RequestInit): Promise<Response> };
  let app: App;

  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(`${ORIGIN}/api/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  /** One request, recorded until its own tail is quiet. */
  async function record(name: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const recording: Recording = { sent: [], responded: false };
    const res = await request.run(recording, () => call(method, path, body, { 'X-OS-Debug-Timing': 'json', ...headers }));
    recording.responded = true;
    const text = await res.text();
    expect([200, 201], `${name}: ${text}`).toContain(res.status);
    for (let seen = -1; seen !== recording.sent.length;) {
      seen = recording.sent.length;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const rows = listOf(recording.sent);
    lists[name] = rows;
    print(name, rows);
    const timing = res.headers.get('server-timing') ?? '';
    console.log(`[store rounds] ${name}: Server-Timing ${/(?:^|,\s*)db[^,]*/.exec(timing)?.[0] ?? '(none)'}`);
    return JSON.parse(text) as Record<string, any>;
  }

  /** One kernel over the database file, signed in as the administrator. */
  async function boot() {
    const client = recordingClient(file);
    const kernel = new ObjectKernel({ logger: { level: 'warn' }, gracefulShutdown: false });
    stop = async () => {
      stop = undefined;
      if (kernel.getState() === 'running') await kernel.shutdown();
      client.close();
    };
    let context!: PluginContext;
    const driver = new TursoDriver({ url: 'libsql://save-rounds.example.turso.io', client: client as never });
    const plugins: unknown[] = [
      { name: 'dogfood.store-rounds-context', version: '1.0.0', async init(ctx: PluginContext) { context = ctx; } },
      // The order of cloud's `ArtifactKernelFactory`, with its options.
      new DefaultDatasourcePlugin({ driver: driver.name, label: 'Project Database' }, { factory: createPrebuiltDriverFactory(driver as never) }),
      new ObjectQLPlugin({ environmentId: ENVIRONMENT_ID, hydrateMetadataFromDb: true, registerProtocol: false }),
      createMetadataProtocolPlugin({ environmentId: ENVIRONMENT_ID }),
      new HonoServerPlugin({ port: 0 }),
      new MetadataPlugin({ watch: false, environmentId: ENVIRONMENT_ID, registerSystemObjects: true, rootDir: dir }),
      new PlatformObjectsPlugin(),
      new AuthPlugin({ secret: 'store-rounds-test-secret-of-32-characters', baseUrl: ORIGIN, manifestDatasource: 'default' }),
      new SecurityPlugin(),
      new SharingServicePlugin(),
      new I18nServicePlugin({ fallbackLocale: 'en' }),
      // The hosted always-on slate, and what it pulls in. The two AI packages are cloud's own.
      new AnalyticsServicePlugin(),
      new AutomationServicePlugin(),
      new RecordChangeTriggerPlugin(),
      new ScheduleTriggerPlugin(),
      new TimeRelativeTriggerPlugin(),
      new ApiTriggerPlugin(),
      new SettingsServicePlugin({ cryptoProvider: new LocalCryptoProvider({ key: secretKey }) }),
      new CacheServicePlugin(),
      new StorageServicePlugin(),
      new EmailServicePlugin(),
      new PackageServicePlugin(),
      new AuditPlugin(),
      new MessagingServicePlugin(),
      new QueueServicePlugin(),
      new JobServicePlugin(),
      ...(SCHEDULED_FLOWS > 0 ? [new AppPlugin(scheduledApp(SCHEDULED_FLOWS) as never)] : []),
      createRestApiPlugin({}),
      createDispatcherPlugin({}),
    ];
    for (const plugin of plugins) await kernel.use(plugin as Plugin);
    await kernel.bootstrap();
    await afterBootSettled(context);
    app = (await kernel.getServiceAsync<{ getRawApp(): App }>('http-server')).getRawApp();

    const signedIn = await call('POST', '/auth/sign-in/email', ADMIN);
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    token = ((await signedIn.json()) as { token: string }).token;
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.OS_HOME = dir;
    Error.stackTraceLimit = 200;
    // A hosted environment's kernel is rebuilt over a database that exists. So the
    // first kernel makes the database and one item, and the second is the one read.
    await boot();
    const created = await call('POST', '/packages', {
      manifest: { id: PACKAGE_ID, name: 'Store rounds', version: '1.0.0', type: 'app', scope: 'project', defaultDatasource: 'default' },
    });
    expect([200, 201], await created.clone().text()).toContain(created.status);
    const saved = await call('PUT', `/meta/dashboard/store_rounds_before?package=${PACKAGE_ID}`, { name: 'store_rounds_before', label: 'Before', widgets: [] });
    expect(saved.status, await saved.clone().text()).toBe(200);
    await stop!();
    await boot();
  }, 120_000);

  afterAll(async () => {
    const out = process.env.OS_STORE_ROUNDS_OUT;
    if (out) {
      mkdirSync(out, { recursive: true });
      for (const [name, rows] of Object.entries(lists)) {
        writeFileSync(join(out, `${name.replaceAll(/[^a-z0-9]+/gi, '-')}.json`), `${JSON.stringify(rows, null, 1)}\n`);
      }
    }
    Error.stackTraceLimit = stackLimit;
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await stop?.();
    rmSync(dir, { recursive: true, force: true });
  });

  it('holds a draft save and a publish of an empty dashboard, new and edited, to their rounds', async () => {
    const at = (name: string, tail = '') => `/meta/dashboard/${name}${tail}?package=${PACKAGE_ID}`;
    // The first pair fills what the process keeps between requests; the second is what a later save costs.
    for (const name of ['store_rounds_first', 'store_rounds_second']) {
      const dashboard = { name, label: 'Store rounds', widgets: [] };
      const draft = await record(`${name} new draft`, 'PUT', `${at(name)}&mode=draft&surface=studio&createOnly=true`, dashboard, { 'If-None-Match': '*' });
      await record(`${name} new publish`, 'POST', at(name, '/publish'), { draftVersion: draft.version }, { 'If-None-Match': '*' });
      const edited = await record(`${name} edit draft`, 'PUT', `${at(name)}&mode=draft&surface=studio`, { ...dashboard, label: 'Store rounds, edited' });
      await record(`${name} edit publish`, 'POST', at(name, '/publish'), { draftVersion: edited.version });
    }
    // The same draft save, sent when "no home currency is recorded" is no longer remembered.
    const ended = 'store_rounds_ended new draft';
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + NONE_REMEMBERED_MS + 1);
    try {
      await record(ended, 'PUT', `${at('store_rounds_ended')}&mode=draft&surface=studio&createOnly=true`, { name: 'store_rounds_ended', label: 'Store rounds', widgets: [] }, { 'If-None-Match': '*' });
    } finally {
      clock.mockRestore();
    }
    expect(lists[ended]!.some((r) => r.args.includes(`"${HOME_CURRENCY_RECORD_NAMESPACE}"`)), `${ended}: asks for the record again`).toBe(true);
    // Controls: the save landed, and the recorder saw both reads and writes of it.
    const read = await call('GET', at('store_rounds_second'));
    expect(((await read.json()) as { item?: { label?: string } }).item?.label).toBe('Store rounds, edited');
    expect(Object.keys(lists)).toHaveLength(9);
    for (const [name, rows] of Object.entries(lists)) {
      const kind = name.replace(/^\S+ /, '') as keyof typeof MOST_ROUNDS;
      const most = MOST_ROUNDS[name === 'store_rounds_first new draft' ? 'first draft of the kernel' : kind];
      expect.soft(roundsOf(rows), `${name}: rounds, of ${most} at most`).toBeLessThanOrEqual(most);
      expect(rows.some((r) => r.kind === 'read' && r.objects.includes('sys_metadata')), name).toBe(true);
      expect(rows.some((r) => r.kind !== 'read' && r.objects.includes('sys_metadata')), name).toBe(true);
    }
  }, 120_000);
});
