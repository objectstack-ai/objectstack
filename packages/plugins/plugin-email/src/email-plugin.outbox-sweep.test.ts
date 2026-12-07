// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// EmailServicePlugin — the boot sweep for stranded `sys_email` rows (#5161).
//
// The crash these reproduce is the one nothing could recover from: a row is
// INSERTED at `status:'queued'` and the process dies before the delivery. The
// row is not synthetic — it is byte-identical to what `send()` / an app's
// `api.write` leaves behind, and it is written straight into the table so no
// afterInsert hook fires, which is exactly what "the process died" looks like
// from the next boot's point of view.
//
// Queue mode runs the REAL DbQueueAdapter, so what is asserted is the whole
// round trip: sweep → job → worker poll → the same row at `sent`.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { DbQueueAdapter } from '@objectstack/service-queue';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { EmailServicePlugin } from './email-plugin.js';
import { EmailService, EMAIL_SEND_QUEUE } from './email-service.js';
import { encodeAttachmentsForRow, encodeHeadersForRow } from './sys-email-payload.js';

// ── harness ────────────────────────────────────────────────────────────────

const NOW = Date.UTC(2026, 7, 4, 12, 0, 0);
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const min = (n: number) => n * 60_000;

/** Let the drain hook's `setTimeout(0)` and its async chain run. */
const flush = () => new Promise((r) => setTimeout(r, 5));

interface EngineOpts {
  /** Make `find` throw for the drain hook's own `where: { id }` re-read. */
  failIdLookup?: boolean;
  /**
   * Store every `sys_email` insert under THIS id instead of the one it was
   * handed, and answer with it — a datasource that assigns its own primary key
   * (#5523). The row the afterInsert hook sees then carries an id `send()` never
   * reserved, which is the whole mechanism the insert contract closes.
   */
  reKeyInsert?: string;
}

/**
 * ObjectQL-shaped engine: `where` (including the `$lt` the age gate uses),
 * `orderBy`, `limit`, and the afterInsert hook registry the outbox drain
 * installs itself into.
 */
function fakeEngine(opts: EngineOpts = {}) {
  const tables = new Map<string, any[]>();
  const hooks: Record<string, Array<(ctx: any) => any>> = {};
  const rowsOf = (t: string) => tables.get(t) ?? [];
  const matches = (row: any, where: Record<string, any>): boolean =>
    Object.entries(where).every(([k, v]) => {
      // [#17612] `$or` — the due bound `DbQueueAdapter.claimBatch` now pushes
      // into SQL. Answered from INSIDE the entries callback so `every` still
      // ANDs it with the sibling keys; an early `return` here would answer a
      // NARROWER query than it was handed, which is shape (a) of
      // `check:where-matcher`'s defect class. Every other `$` key still throws:
      // that gate's criterion is answer-correctly-or-refuse, never silently wrong.
      if (k === '$or') return (v as Array<Record<string, any>>).some((leg) => matches(row, leg));
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        return Object.entries(v).every(([op, target]) => {
          // `$lt`'s existing semantics are left exactly as they were — this
          // change adds only what #17612 makes reachable.
          if (op === '$lt') return row[k] < (target as any);
          // NULL-safe like SQL: a row with no value never satisfies `$lte`.
          if (op === '$lte') return row[k] != null && row[k] <= (target as any);
          // [#38578] `$in` — the claim write's id set (`id: { $in: ids }`).
          if (op === '$in') return (target as unknown[]).includes(row[k]);
          throw new Error(`fakeEngine: unsupported operator ${op}`);
        });
      }
      // `where: { k: null }` is IS NULL — an absent column and an explicit
      // null are the same absence, which `row[k] === v` could not say.
      if (v === null) return row[k] == null;
      return row[k] === v;
    });
  const engine = {
    tables,
    rows: (t: string) => [...rowsOf(t)],
    /** Seed a row WITHOUT firing hooks — "the process died after the insert". */
    seed(table: string, row: Record<string, any>) {
      const t = rowsOf(table);
      t.push({ ...row });
      tables.set(table, t);
    },
    registerHook(event: string, fn: (ctx: any) => any, _meta?: unknown) {
      (hooks[event] ??= []).push(fn);
    },
    unregisterHooksByPackage(_pkg: string) { /* single-boot harness */ },
    /** The registered afterInsert handlers, for poisoning them directly. */
    afterInsertHooks: () => hooks.afterInsert ?? [],
    async find(table: string, o: any = {}) {
      if (opts.failIdLookup && table === 'sys_email' && typeof o?.where?.id === 'string') {
        throw new Error('datasource connection lost');
      }
      let out = o.where ? rowsOf(table).filter((r) => matches(r, o.where)) : [...rowsOf(table)];
      for (const ord of [...(o.orderBy ?? [])].reverse()) {
        out.sort((a, b) => {
          const av = a[ord.field], bv = b[ord.field];
          if (av === bv) return 0;
          return (av > bv ? 1 : -1) * (ord.order === 'desc' ? -1 : 1);
        });
      }
      if (o.offset) out = out.slice(o.offset);
      if (o.limit) out = out.slice(0, o.limit);
      return out;
    },
    async insert(table: string, data: any) {
      const reKeyed = opts.reKeyInsert && table === 'sys_email';
      const row = reKeyed ? { ...data, id: opts.reKeyInsert } : { ...data };
      const t = rowsOf(table);
      t.push(row);
      tables.set(table, t);
      for (const fn of hooks.afterInsert ?? []) await fn({ object: table, result: row });
      return { id: row.id };
    },
    async update(table: string, patch: any, options?: any) {
      // [#38578] Opened with ObjectQL.update's OWN dispatch predicate: the
      // queue's claim, settle and lease writes are predicate writes
      // (`multi: true`) that rewrite the rows their `where` matches and report
      // how many — a by-id-only double turns them unconditional or refuses them.
      const dispatch = assertEngineUpdateDispatch(patch, options);
      if (dispatch.kind === 'multi') {
        const hit = rowsOf(table).filter((x) => matches(x, options?.where ?? {}));
        for (const x of hit) Object.assign(x, patch);
        return hit.length;
      }
      const r = rowsOf(table).find((x) => x.id === patch.id);
      if (!r) throw new Error(`row ${patch.id} not found in ${table}`);
      Object.assign(r, patch);
      return r;
    },
    async delete(table: string, o: any) {
      // [#4550] Pinned to ObjectQL.delete's OWN dispatch predicate, like the
      // other doubles in this package. A fake looser than the engine it stands
      // in for is how #4434 shipped a dead REST route with its suite green, and
      // the case a hand-written mirror always drops is the scalar test
      // (`where: { id: { $in: [...] } }` looks like an id and is not one).
      const dispatch = assertEngineDeleteDispatch(o);
      if (dispatch.kind === 'multi') {
        const survivors = rowsOf(table).filter((r) => !matches(r, o?.where ?? {}));
        const deleted = rowsOf(table).length - survivors.length;
        tables.set(table, survivors);
        return { deleted };
      }
      tables.set(table, rowsOf(table).filter((r) => r.id !== dispatch.id));
      return { id: dispatch.id };
    },
  };
  return engine;
}

function fakeCtx(services: Record<string, unknown>) {
  const handlers: Record<string, Array<() => Promise<void> | void>> = {};
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return {
    logger,
    getService: <T,>(name: string): T => {
      if (!(name in services)) throw new Error(`service '${name}' not registered`);
      return services[name] as T;
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: (name: string, fn: () => Promise<void> | void) => { (handlers[name] ??= []).push(fn); },
    fire: async (name: string) => { for (const fn of handlers[name] ?? []) await fn(); },
  };
}

function fakeClock(startMs = NOW) {
  let t = startMs;
  return { now: () => new Date(t), advance: (ms: number) => { t += ms; } };
}

interface BootOpts {
  queue?: boolean;
  plugin?: Record<string, unknown>;
  transport?: { send: (m: any) => Promise<any> };
  engine?: EngineOpts;
}

async function boot(opts: BootOpts = {}) {
  const engine = fakeEngine(opts.engine);
  const clock = fakeClock();
  const transport = opts.transport ?? { send: vi.fn(async () => ({ messageId: '<sent@x>' })) };
  const adapter = new DbQueueAdapter({
    engine: engine as never,
    clock,
    options: { autoStart: false, pollIntervalMs: 60_000, defaultMaxAttempts: 3 },
  });
  const services: Record<string, unknown> = { manifest: { register: () => {} }, objectql: engine };
  if (opts.queue) services.queue = adapter;

  const ctx = fakeCtx(services);
  const plugin = new EmailServicePlugin({ transport, ...(opts.plugin ?? {}) });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);

  /** A row `send()` (or an app write) committed, then the process died. */
  const strand = (id: string, createdAt: string) => engine.seed('sys_email', {
    id,
    from_address: 'no-reply@example.test',
    to_addresses: 'user@example.test',
    subject: `Stranded ${id}`,
    body_text: 'hello',
    status: 'queued',
    attempt_count: 0,
    created_at: createdAt,
  });

  /**
   * The same crash, for a message that carried custom headers and a small
   * attachment (#5177) — the columns are written exactly as `send()` writes
   * them, via the same encoders.
   */
  const strandWithParts = (id: string, createdAt: string) => {
    const encoded = encodeAttachmentsForRow([
      { filename: '对账单.txt', content: '金额:¥1.00', cid: 'stmt@inline' },
    ]);
    if (encoded.kind !== 'inline') throw new Error(`fixture is not storable: ${encoded.kind}`);
    engine.seed('sys_email', {
      id,
      from_address: 'no-reply@example.test',
      to_addresses: 'user@example.test',
      subject: `Stranded ${id}`,
      body_text: 'hello',
      headers_json: encodeHeadersForRow({ 'X-Campaign': 'spring' }),
      attachments_json: encoded.json,
      status: 'queued',
      attempt_count: 0,
      created_at: createdAt,
    });
  };

  return {
    plugin, ctx, engine, adapter, clock, transport, strand, strandWithParts,
    service: () => services.email as EmailService,
    sysEmail: () => engine.rows('sys_email'),
    jobs: () => engine.rows('sys_job_queue'),
    /** Boot, then wait for the (deliberately un-awaited) sweep to settle. */
    async ready() {
      await ctx.fire('kernel:ready');
      return plugin.outboxSweepSettled;
    },
  };
}

const errorLines = (ctx: { logger: { error: ReturnType<typeof vi.fn> } }) =>
  ctx.logger.error.mock.calls.map((c) => String(c[0]));
const infoLines = (ctx: { logger: { info: ReturnType<typeof vi.fn> } }) =>
  ctx.logger.info.mock.calls.map((c) => String(c[0]));

beforeEach(() => { vi.clearAllMocks(); vi.setSystemTime(new Date(NOW)); });

// ── inline mode ────────────────────────────────────────────────────────────

describe('boot sweep — inline delivery', () => {
  it('advances a row stranded by a crash to sent, instead of leaving it at queued forever', async () => {
    const h = await boot();
    h.strand('row-crashed', ago(min(30)));

    const swept = await h.ready();

    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.sysEmail()[0]).toMatchObject({
      id: 'row-crashed', status: 'sent', message_id: '<sent@x>', attempt_count: 1,
    });
    expect(swept).toMatchObject({ scanned: 1, sent: 1, failed: 0 });
    expect(infoLines(h.ctx).join('\n')).toMatch(/outbox sweep — 1 sys_email row\(s\) stranded/);
  });

  it('finalizes an unsendable row as failed rather than leaving it stranded', async () => {
    const h = await boot({ transport: { send: vi.fn(async () => { throw new Error('535 auth failed'); }) } });
    h.strand('row-bad', ago(min(30)));

    const swept = await h.ready();

    expect(h.sysEmail()[0]).toMatchObject({ id: 'row-bad', status: 'failed', attempt_count: 1 });
    expect(String(h.sysEmail()[0].error)).toMatch(/535 auth failed/);
    expect(swept).toMatchObject({ failed: 1 });
    expect(errorLines(h.ctx).join('\n')).toMatch(/never reached a recipient/);
  });

  it('re-delivers a stranded row WITH its headers and attachment, inline too (#5177)', async () => {
    // Inline mode reaches the transport straight from the sweep, so this is
    // the shortest path from a persisted row to the wire — and the one that
    // proves the columns, not the queue, are what carries the parts.
    const h = await boot();
    h.strandWithParts('row-rich-inline', ago(min(30)));

    const swept = await h.ready();

    expect(swept).toMatchObject({ scanned: 1, sent: 1 });
    expect(vi.mocked(h.transport.send).mock.calls[0][0]).toMatchObject({
      headers: { 'X-Campaign': 'spring' },
      attachments: [{ filename: '对账单.txt', content: '金额:¥1.00', cid: 'stmt@inline' }],
    });
  });

  it('does not touch a row that was inserted seconds ago', async () => {
    // Another instance is delivering it right now; a boot must not race it.
    const h = await boot();
    h.strand('row-fresh', ago(3_000));

    const swept = await h.ready();

    expect(h.transport.send).not.toHaveBeenCalled();
    expect(h.sysEmail()[0]).toMatchObject({ status: 'queued' });
    expect(swept).toMatchObject({ scanned: 0 });
  });
});

// ── queue mode ─────────────────────────────────────────────────────────────

describe('boot sweep — durable queue delivery', () => {
  it('re-queues the stranded row as an { rowId } job that a worker then delivers', async () => {
    const h = await boot({ queue: true, plugin: { queueDelivery: true } });
    h.strand('row-crashed', ago(min(30)));

    const swept = await h.ready();

    // The sweep publishes; it does NOT deliver in the boot path.
    expect(swept).toMatchObject({ scanned: 1, requeued: 1, sent: 0 });
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(h.jobs()).toHaveLength(1);
    expect(h.jobs()[0]).toMatchObject({ queue: EMAIL_SEND_QUEUE, status: 'pending' });
    // Same payload shape as send()'s own publish — one producer, not two.
    expect(JSON.parse(h.jobs()[0].payload_json)).toEqual({ rowId: 'row-crashed' });
    expect(h.jobs()[0].idempotency_key).toBe('sys_email:row-crashed');

    await h.adapter.pollOnce();

    expect(h.sysEmail()).toHaveLength(1);              // still ONE row
    expect(h.sysEmail()[0]).toMatchObject({ id: 'row-crashed', status: 'sent', attempt_count: 1 });
    expect(h.jobs()[0]).toMatchObject({ status: 'completed' });
  });

  it('re-delivers a stranded row WITH its headers and attachment (#5177)', async () => {
    // A crash must not silently downgrade the message. Before #5177 the row
    // had nowhere to keep either part, so a swept row was necessarily sent
    // stripped — the loss looked exactly like a successful delivery.
    const h = await boot({ queue: true, plugin: { queueDelivery: true } });
    h.strandWithParts('row-rich', ago(min(30)));

    await h.ready();
    await h.adapter.pollOnce();

    expect(h.sysEmail()[0]).toMatchObject({ id: 'row-rich', status: 'sent' });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.transport.send).mock.calls[0][0]).toMatchObject({
      headers: { 'X-Campaign': 'spring' },
      attachments: [{ filename: '对账单.txt', content: '金额:¥1.00', cid: 'stmt@inline' }],
    });
  });

  it('collapses onto an existing pending job instead of racing a second worker', async () => {
    // The other half of a crash: the row AND its job survived (the process died
    // between publishing and the worker running). Re-publishing a second job
    // would put two workers on one row.
    const h = await boot({ queue: true, plugin: { queueDelivery: true } });
    h.strand('row-published', ago(min(30)));
    await h.adapter.publish(EMAIL_SEND_QUEUE, { rowId: 'row-published' }, {
      idempotencyKey: 'sys_email:row-published',
    });

    await h.ready();

    expect(h.jobs()).toHaveLength(1);

    await h.adapter.pollOnce();
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.sysEmail()[0]).toMatchObject({ status: 'sent' });
  });
});

// ── the drain hook's own failures ──────────────────────────────────────────

describe('drain-hook failures are reported at error, with consequence and fix', () => {
  it('a delivery that throws is an error, not a warn — the mail was not sent', async () => {
    const h = await boot({ engine: { failIdLookup: true } });
    await h.ready();

    // An app-inserted outbox row: the hook fires, its re-read explodes.
    await h.engine.insert('sys_email', {
      id: 'row-app', from_address: 'a@b.test', to_addresses: 'c@d.test',
      subject: 'App', body_text: 'x', status: 'queued', created_at: new Date(NOW).toISOString(),
    });
    await flush();

    const line = errorLines(h.ctx).find((l) => l.includes('outbox drain FAILED'));
    expect(line, 'drain failure must be reported at error level').toBeTruthy();
    expect(h.ctx.logger.warn.mock.calls.map((c) => String(c[0])).join('\n')).not.toMatch(/outbox drain/);
    expect(line!).toMatch(/row 'row-app'/);
    expect(line!).toMatch(/was NOT sent/);                 // consequence …
    expect(line!).toMatch(/stays at `queued`/);            // … concretely
    expect(line!).toMatch(/boot outbox sweep/);            // fix: what picks it up
    expect(line!).toMatch(/Durable queue delivery/);       // fix: how to stop waiting
    expect(line!).toMatch(/datasource connection lost/);   // cause
  });

  it('a hook that breaks before it can even schedule delivery is an error too', async () => {
    const h = await boot();
    await h.ready();

    // A row object whose property access throws — the synchronous arm of the
    // hook, which used to swallow into a warn nobody reads.
    const poison = new Proxy({}, { get() { throw new Error('row proxy exploded'); } });
    for (const fn of h.engine.afterInsertHooks()) await fn(poison);

    const line = errorLines(h.ctx).find((l) => l.includes('outbox drain hook error'));
    expect(line, 'hook breakage must be reported at error level').toBeTruthy();
    expect(line!).toMatch(/never scheduled for delivery/);
    expect(line!).toMatch(/boot outbox sweep/);
    expect(line!).toMatch(/row proxy exploded/);
  });

  it('reports at error when the sweep itself cannot run', async () => {
    const h = await boot();
    h.engine.find = (async () => { throw new Error('no such table: sys_email'); }) as never;

    const swept = await h.ready();

    expect(swept).toBeUndefined();
    const line = errorLines(h.ctx).find((l) => l.includes('boot sweep of stranded sys_email rows FAILED'));
    expect(line, 'a swallowed sweep failure is the durability loss itself').toBeTruthy();
    expect(line!).toMatch(/still sitting at `queued`/);
    expect(line!).toMatch(/no such table/);
  });
});

// ── the default path is untouched ──────────────────────────────────────────

describe('normal delivery is unchanged', () => {
  it('send() still delivers inline and the sweep finds nothing to do', async () => {
    const h = await boot();
    const swept = await h.ready();

    const res = await h.service().send({ to: 'a@b.com', from: 'x@y.com', subject: 'Hi', text: 'hello' });

    expect(res).toMatchObject({ status: 'sent', messageId: '<sent@x>' });
    expect(swept).toMatchObject({ scanned: 0 });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  });

  it('an app-inserted row is still drained by the afterInsert hook, exactly once', async () => {
    // The drain sends a row the service did not write from the configured sender.
    const h = await boot({ plugin: { defaultFrom: { address: 'no-reply@example.test' } } });
    await h.ready();

    await h.engine.insert('sys_email', {
      id: 'row-app', from_address: 'a@b.test', to_addresses: 'c@d.test',
      subject: 'App', body_text: 'x', status: 'queued', attempt_count: 0,
      created_at: new Date(NOW).toISOString(),
    });
    await flush();

    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.sysEmail()[0]).toMatchObject({ id: 'row-app', status: 'sent', message_id: '<sent@x>' });
    expect(h.ctx.logger.error).not.toHaveBeenCalled();
  });
});

describe('an app-inserted row is sent from the configured sender', () => {
  it('whatever sender its columns and headers name', async () => {
    const h = await boot({ plugin: { defaultFrom: { name: 'Acme', address: 'no-reply@example.test' } } });
    await h.ready();

    await h.engine.insert('sys_email', {
      id: 'row-named', from_address: 'ceo@example.test', to_addresses: 'c@d.test',
      subject: 'App', body_text: 'x', status: 'queued', attempt_count: 0,
      headers_json: JSON.stringify({ Sender: 'ceo@example.test', 'X-Campaign': 'q4' }),
      created_at: new Date(NOW).toISOString(),
    });
    await flush();

    expect(h.transport.send).toHaveBeenCalledTimes(1);
    const sent = (h.transport.send as any).mock.calls[0][0];
    expect(sent.from).toBe('Acme <no-reply@example.test>');
    expect(sent.headers ?? {}).toEqual({ 'X-Campaign': 'q4' });
  });
});

// ── the insert id contract, at the seam that motivated it (#5523) ───────────

describe('a datasource that re-keys a sys_email insert', () => {
  it('makes send() reject by name instead of double-sending through the drain hook', async () => {
    // The full mechanism, end to end, through the REAL plugin persistence
    // adapter (which forwards the engine's own answer rather than laundering it
    // back into `row.id`):
    //
    //   send() mints id → reserves it → engine.insert stores the row under
    //   'db-pk-7' and fires afterInsert with THAT id → the drain hook asks
    //   isServiceManaged('db-pk-7'), gets false, and schedules a delivery of
    //   its own → insert returns 'db-pk-7'.
    //
    // Before the contract check, `send()` then adopted 'db-pk-7' and delivered
    // the message a second time down its own path: two deliveries of one mail
    // and two terminal updates racing on one row. The only thing that ever
    // stopped it was the drain hook's `setTimeout(0)` losing to send()'s inline
    // delivery — so this transport is deliberately SLOWER than that timer,
    // which is what real network I/O is. Reverting the check turns the
    // `toHaveBeenCalledTimes(1)` below into 2.
    const transport = {
      send: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 25));
        return { messageId: '<sent@x>' };
      }),
    };
    const h = await boot({ engine: { reKeyInsert: 'db-pk-7' }, transport, plugin: { defaultFrom: { address: 'no-reply@example.test' } } });
    await h.ready();

    await expect(
      h.service().send({ to: 'a@b.com', from: 'x@y.com', subject: 'Hi', text: 'hello' }),
    ).rejects.toThrow(/EmailPersistence\.insert must return the row's own id/);

    // Give the hook's already-scheduled delivery time to finish. It is NOT
    // cancellable: the hook runs synchronously inside `engine.insert`, i.e.
    // before `insert` has even returned to the service, so the contract check
    // cannot pre-empt it. What the check removes is send()'s SECOND delivery —
    // the row that did land is still delivered once, by the hook, and the
    // caller is told loudly that its persistence is misconfigured.
    await new Promise((r) => setTimeout(r, 120));

    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(h.sysEmail()).toHaveLength(1);
    expect(h.sysEmail()[0]).toMatchObject({ id: 'db-pk-7', status: 'sent' });
  });
});

// ── a send issued before this plugin's own kernel:ready (#23946) ────────────

/**
 * Registers what the email plugin resolves at `init`, in ObjectQL's slot (its
 * hard dependency): this file's engine as `objectql`, the manifest door, and a
 * `protocol` whose layered `email_template` list serves exactly what that door
 * was handed — the email plugin's own code-declared built-ins.
 */
class EngineFixturePlugin implements Plugin {
  name = 'com.objectstack.engine.objectql';
  type = 'standard' as const;
  version = '1.0.0';
  providesServices = ['objectql', 'manifest', 'protocol'];
  readonly engine = fakeEngine();
  private readonly manifests: Array<Record<string, any>> = [];
  init(ctx: PluginContext): void {
    ctx.registerService('objectql', this.engine);
    ctx.registerService('manifest', { register: (m: Record<string, any>) => { this.manifests.push(m); } });
    ctx.registerService('protocol', {
      getMetaItemsForExecution: async ({ type }: { type: string }) => ({
        items: type === 'email_template' ? this.manifests.flatMap((m) => m.emailTemplates ?? []) : [],
      }),
    });
  }
}

/**
 * Stands in for plugin-auth's dev admin seed: a plugin that depends on ObjectQL
 * only (as `AuthPlugin` does), is registered ahead of the email plugin (as the
 * served composition orders them), and from its own `kernel:ready` hook makes
 * the verification send plugin-auth hands better-auth. A throw is caught and
 * kept — better-auth's `runInBackgroundOrAwait` logs it and swallows it.
 */
class EarlySenderPlugin implements Plugin {
  name = 'test.early-verification-sender';
  type = 'standard' as const;
  version = '1.0.0';
  dependencies = ['com.objectstack.engine.objectql'];
  readonly seen: { drainHooksAtSend?: number; result?: { id: string; status: string }; error?: unknown } = {};
  constructor(private readonly engine: ReturnType<typeof fakeEngine>) {}
  init(): void { /* nothing to register */ }
  start(ctx: PluginContext): void {
    ctx.hook('kernel:ready', async () => {
      // The email plugin installs its outbox drain from ITS kernel:ready, so
      // "none yet" is the measured proof that this send runs ahead of it.
      this.seen.drainHooksAtSend = this.engine.afterInsertHooks().length;
      try {
        const email = ctx.getService<EmailService>('email');
        this.seen.result = await email.sendTemplate({
          template: 'auth.verify_email',
          to: { address: 'admin@example.test', name: 'Dev Admin' },
          data: {
            user: { name: 'Dev Admin', email: 'admin@example.test', id: 'usr_seed' },
            verificationUrl: 'https://example.test/verify?token=t1',
            verificationCode: '305417',
            token: 't1',
            expiresInMinutes: 60,
            appName: 'Acme',
          },
          relatedObject: 'sys_user',
          relatedId: 'usr_seed',
        });
      } catch (err) {
        this.seen.error = err;
      }
    });
  }
}

describe('a template send from an earlier-starting plugin\'s kernel:ready (#23946)', () => {
  it('renders, persists its sys_email row and delivers once — no TEMPLATE_NOT_FOUND', async () => {
    const transport = { send: vi.fn(async (_m: Record<string, any>) => ({ messageId: '<early@x>' })) };
    const kernel = new LiteKernel({ logger: { level: 'error' } });
    const fixture = new EngineFixturePlugin();
    const sender = new EarlySenderPlugin(fixture.engine);
    const plugin = new EmailServicePlugin({ transport, defaultFrom: { address: 'no-reply@example.test' } });
    kernel.use(fixture);
    kernel.use(sender);
    kernel.use(plugin);
    await kernel.bootstrap();
    await plugin.outboxSweepSettled;
    await flush();

    // POSITIVE CONTROL — the send really ran before the email plugin's own
    // kernel:ready wiring, and that wiring did run afterwards.
    expect(sender.seen.drainHooksAtSend).toBe(0);
    expect(fixture.engine.afterInsertHooks()).toHaveLength(1);

    // THE PIN. Before the fix this was `TEMPLATE_NOT_FOUND: no templateLoader
    // configured on EmailService`, and no row.
    expect(sender.seen.error).toBeUndefined();
    expect(sender.seen.result).toMatchObject({ status: 'sent' });
    const rows = fixture.engine.rows('sys_email');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: sender.seen.result?.id,
      status: 'sent',
      message_id: '<early@x>',
      subject: 'Verify your Acme email address',
      to_addresses: 'Dev Admin <admin@example.test>',
      related_object: 'sys_user',
      related_id: 'usr_seed',
    });
    // Delivered once: the boot sweep that runs after it finds nothing stranded.
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(transport.send.mock.calls[0][0]).toMatchObject({ subject: 'Verify your Acme email address' });

    await kernel.shutdown();
  });
});

// ── identity mail: the deployment-level sibling (ADR-0131 D7, Q2 A) ────────
//
// Identity mail — about a person, not an organization — persists to
// `sys_identity_email`, and the same pipeline serves it. Expand-first: rows an
// 18.0 install wrote to `sys_email` for that mail (organization-less,
// `related_object: 'sys_user'`), and the `{ rowId }` jobs it queued for them,
// stay where they are and keep being read and delivered from there.

const IDENTITY = 'sys_identity_email';

/** A row as an 18.0 install wrote a verification mail: in `sys_email`, no organization. */
const eighteenZeroIdentityRow = (id: string, createdAt: string) => ({
  id,
  from_address: 'no-reply@example.test',
  to_addresses: 'registrant@example.test',
  subject: 'Verify your email',
  body_text: 'verify: http://x/verify?token=t',
  related_object: 'sys_user',
  related_id: 'usr_registrant',
  status: 'queued',
  attempt_count: 0,
  created_at: createdAt,
});

const identityInput = {
  to: 'registrant@example.test',
  from: 'no-reply@example.test',
  subject: 'Verify your email',
  text: 'verify: http://x/verify?token=t',
  relatedObject: 'sys_user',
  relatedId: 'usr_registrant',
  identityMail: true,
};

describe('[ADR-0131 D7, Q2 A] identity mail is written to sys_identity_email', () => {
  it('a fresh send lands in the sibling, with no organization key, and sys_email gets nothing', async () => {
    const h = await boot();
    await h.ready();

    const res = await h.service().send(identityInput);

    expect(res.status).toBe('sent');
    const rows = h.engine.rows(IDENTITY);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: res.id, status: 'sent', related_object: 'sys_user', message_id: '<sent@x>' });
    expect('organization_id' in rows[0]).toBe(false);
    expect(h.sysEmail()).toEqual([]);
  });

  it('tenant mail is unchanged: no identityMail, the row is sys_email\'s and keeps its organization', async () => {
    const h = await boot();
    await h.ready();

    const res = await h.service().send({ ...identityInput, identityMail: undefined, organizationId: 'org_a' });

    expect(h.sysEmail()).toEqual([expect.objectContaining({ id: res.id, organization_id: 'org_a', status: 'sent' })]);
    expect(h.engine.rows(IDENTITY)).toEqual([]);
  });

  it('identityMail beside organizationId is refused, and the refusal is recorded in the sibling without the organization', async () => {
    const h = await boot();
    await h.ready();

    await expect(h.service().send({ ...identityInput, organizationId: 'org_a' })).rejects.toThrow(
      /^VALIDATION_FAILED: identityMail and organizationId cannot be sent together/,
    );

    expect(h.transport.send).not.toHaveBeenCalled();
    const rows = h.engine.rows(IDENTITY);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'failed' });
    expect(String(rows[0].error)).toMatch(/^rejected before delivery: VALIDATION_FAILED/);
    expect('organization_id' in rows[0]).toBe(false);
    expect(h.sysEmail()).toEqual([]);
  });

  it('queue mode: the job names the sibling, and the worker delivers the sibling row in place', async () => {
    const h = await boot({ queue: true, plugin: { queueDelivery: true } });
    await h.ready();

    const res = await h.service().send(identityInput);

    expect(res.status).toBe('queued');
    expect(h.jobs()).toHaveLength(1);
    expect(JSON.parse(h.jobs()[0].payload_json)).toEqual({ rowId: res.id, object: IDENTITY });
    expect(h.jobs()[0].idempotency_key).toBe(`${IDENTITY}:${res.id}`);

    await h.adapter.pollOnce();

    expect(h.engine.rows(IDENTITY)).toEqual([expect.objectContaining({ id: res.id, status: 'sent', attempt_count: 1 })]);
    expect(h.sysEmail()).toEqual([]);
    expect(h.jobs()[0]).toMatchObject({ status: 'completed' });
  });

  it('the outbox drain hook delivers a queued row inserted into the sibling', async () => {
    const h = await boot({ plugin: { defaultFrom: { address: 'no-reply@example.test' } } });
    await h.ready();

    await h.engine.insert(IDENTITY, { ...eighteenZeroIdentityRow('id-drained', ago(0)) });
    await flush();

    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.engine.rows(IDENTITY)[0]).toMatchObject({ id: 'id-drained', status: 'sent' });
  });

  it('the boot sweep delivers a row stranded in the sibling', async () => {
    const h = await boot();
    h.engine.seed(IDENTITY, eighteenZeroIdentityRow('id-stranded', ago(min(30))));

    const swept = await h.ready();

    expect(swept).toMatchObject({ scanned: 1, sent: 1 });
    expect(h.engine.rows(IDENTITY)[0]).toMatchObject({ id: 'id-stranded', status: 'sent' });
    expect(infoLines(h.ctx).join('\n')).toMatch(/outbox sweep — 1 sys_identity_email row\(s\) stranded/);
  });
});

describe('[ADR-0131 D7, Q2 A] expand-first: identity rows an 18.0 install wrote to sys_email are still read', () => {
  it('the boot sweep delivers an 18.0 identity row from sys_email, in place, and moves nothing', async () => {
    const h = await boot();
    h.engine.seed('sys_email', eighteenZeroIdentityRow('row-18-0', ago(min(30))));

    const swept = await h.ready();

    expect(swept).toMatchObject({ scanned: 1, sent: 1 });
    expect(h.sysEmail()).toEqual([expect.objectContaining({ id: 'row-18-0', status: 'sent', related_object: 'sys_user' })]);
    expect(h.engine.rows(IDENTITY)).toEqual([]);
  });

  it('an 18.0 { rowId } job with no object reads sys_email and delivers that row', async () => {
    const h = await boot({ queue: true, plugin: { queueDelivery: true } });
    h.engine.seed('sys_email', eighteenZeroIdentityRow('row-18-0-job', ago(3_000)));
    await h.ready();
    // The job exactly as an 18.0 process published it: no `object` member.
    await h.adapter.publish(EMAIL_SEND_QUEUE, { rowId: 'row-18-0-job' });

    await h.adapter.pollOnce();

    expect(h.sysEmail()).toEqual([expect.objectContaining({ id: 'row-18-0-job', status: 'sent', attempt_count: 1 })]);
    expect(h.engine.rows(IDENTITY)).toEqual([]);
  });

  it('a job naming no mail log is refused loudly, and no row anywhere is touched', async () => {
    const h = await boot({ queue: true, plugin: { queueDelivery: true } });
    h.engine.seed('sys_email', eighteenZeroIdentityRow('row-x', ago(3_000)));
    await h.ready();
    await h.adapter.publish(EMAIL_SEND_QUEUE, { rowId: 'row-x', object: 'sys_user' });

    await h.adapter.pollOnce();

    expect(h.transport.send).not.toHaveBeenCalled();
    expect(h.sysEmail()[0]).toMatchObject({ status: 'queued' });
    expect(errorLines(h.ctx).join('\n')).toMatch(/names 'sys_user', which is not a mail log/);
  });
});
