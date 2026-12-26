// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44861] An import job whose worker is gone ends, and what it wrote can be undone.
 *
 * Over the REAL routes, engine and protocol, on a SQLite FILE, so a second server
 * can open what the first one left. "The server went away" is a task write that
 * never answers, followed by the engine being destroyed: the worker is a promise,
 * and a promise that never settles runs no line after it, as in a dead process.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { SysImportJob } from '@objectstack/platform-objects/audit';
import { ImportJobProgressSchema, ImportJobSummarySchema, UndoImportJobResponseSchema } from '@objectstack/spec/api';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';
import {
  IMPORT_JOB_HEARTBEAT_MS, IMPORT_JOB_INTERRUPTED, IMPORT_JOB_LEASE_MS, IMPORT_JOB_LOST_MS, IMPORT_JOB_RETRY_MS, IMPORT_JOB_STALE_MS,
  ImportJobWatch, ImportJobWriter, settleImportJob,
} from './import-job-lifetime.js';
import { IMPORT_UNDO_ANSWER_MS, IMPORT_UNDO_PROGRESS_EVERY } from './import-undo-run.js';

// The larger cases start two engines and write hundreds of rows to a real file, one by one:
// about 1 s alone and 3 to 6 s on a loaded CI machine, past the default limit of 5 s.
vi.setConfig({ testTimeout: 30_000 });

const TASK = {
  name: 'task', label: 'Task', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true, label: 'ID' },
    title: { name: 'title', type: 'text' as const, label: '标题' },
    done: { name: 'done', type: 'boolean' as const, label: '完成' },
    score: { name: 'score', type: 'number' as const, label: '分数' },
  },
};

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, holds: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 600; i++) { if (await holds()) return; await tick(); }
  throw new Error(`never happened: ${what}`);
}

function makeRes() {
  const res: any = {
    write: () => true, end: () => {}, header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

let dir: string;
let file: string;
const live: ObjectQL[] = [];
beforeEach(() => {
  steady = 0;
  const now = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => now() + steady);
  dir = mkdtempSync(join(tmpdir(), 'import-job-'));
  file = join(dir, 'data.db');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (live.length) { try { await live.pop()?.destroy(); } catch { /* already closed */ } }
  rmSync(dir, { recursive: true, force: true });
});

/** One server on the shared file. */
async function serve(decorateDriver?: (driver: any) => void) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  decorateDriver?.(driver);
  const engine = new ObjectQL();
  live.push(engine);
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(TASK as any);
  engine.registry.registerObject(SysImportJob as any);
  await engine.syncSchemas();
  const orgs = await engine.find('sys_organization', { where: {} }).catch(() => []);
  if (orgs.length === 0) await installDefaultOrganization(engine).catch(() => { /* the first server installed it */ });
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(http as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const call = async (method: string, path: string, req: any) => {
    const route: any = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/data/${path}`);
    const res = makeRes();
    await route.handler({ query: {}, ...req }, res);
    return res;
  };
  const progress = async (jobId: string) => (await call('GET', 'import/jobs/:jobId', { params: { jobId } }))._json;
  const undo = (jobId: string) => call('POST', 'import/jobs/:jobId/undo', { params: { jobId } });
  return {
    engine, protocol, progress, undo,
    start: async (body: any): Promise<string> => (await call('POST', ':object/import/jobs', { params: { object: 'task' }, body }))._json.jobId,
    results: async (jobId: string) => (await call('GET', 'import/jobs/:jobId/results', { params: { jobId } }))._json,
    list: async (query: any = {}) => (await call('GET', 'import/jobs', { params: {}, query }))._json.jobs,
    cancel: (jobId: string) => call('POST', 'import/jobs/:jobId/cancel', { params: { jobId } }),
    /**
     * Undo the job and read how the undo ended. The route answers after
     * {@link IMPORT_UNDO_ANSWER_MS} whether it has ended or not, so the ending is
     * read from the job; an answer that did wait for it must say the same.
     */
    undone: async (jobId: string) => {
      const answer = (await undo(jobId))._json;
      expect(UndoImportJobResponseSchema.strict().safeParse(answer).success).toBe(true);
      let job = await progress(jobId);
      while (job.undo?.state === 'running') { await tick(); job = await progress(jobId); }
      const { deleted, restored, failed, failures, unrecorded } = job.undo;
      const ended = { success: !!job.revertedAt, deleted, restored, failed, failures, ...(unrecorded ? { unrecorded } : {}) };
      if (!answer.running) expect(answer).toEqual({ jobId, object: 'task', ...ended });
      return ended;
    },
    tasks: () => engine.find('task', { where: {} }),
    row: async (jobId: string) => (await engine.find('sys_import_job', { where: { id: jobId } }))[0],
    /** The process goes away. */
    kill: async () => { live.splice(live.indexOf(engine), 1); await engine.destroy(); },
  };
}

/** Task writes stop answering from write number `from` on; `lands` lets that write commit first. */
function goesSilent(op: 'bulkCreate' | 'update' | 'delete', from: number, lands = false) {
  const state = { calls: 0, silent: false, release: () => {} };
  const gate = new Promise<void>((resolve) => { state.release = resolve; });
  return {
    state,
    decorate: (driver: any) => {
      const original = driver[op].bind(driver);
      driver[op] = async (object: string, ...rest: any[]) => {
        if (object !== 'task' || ++state.calls < from) return original(object, ...rest);
        const answer = lands ? await original(object, ...rest) : undefined;
        state.silent = true;
        await gate;
        return lands ? answer : original(object, ...rest);
      };
    },
  };
}

const newRows = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `t${i}` }));
/** How far the steady clock was moved on. */
let steady = 0;
/** Time passes, by both clocks; timers keep running in real time. */
const later = (ms: number) => {
  steady += ms;
  const now = Date.now();
  vi.useFakeTimers({ toFake: ['Date'], now: now + ms });
};
/** The caller of this server may not read import jobs. */
function hideJobs({ protocol }: { protocol: any }): void {
  const findData = protocol.findData.bind(protocol);
  protocol.findData = async (request: any) => {
    if (request.object === 'sys_import_job' && !request.context?.isSystem) {
      throw Object.assign(new Error('no access'), { code: 'PERMISSION_DENIED', status: 403 });
    }
    return findData(request);
  };
}

/** The wall clocks of two servers differ; no time passes. */
const clocksApart = (ms: number) => { const now = Date.now(); vi.useFakeTimers({ toFake: ['Date'], now: now + ms }); };

describe('an import cut off by a restart', () => {
  it('reads running until its worker has been silent for too long, then ends as interrupted, and undo removes what it created', async () => {
    const stop = goesSilent('bulkCreate', 3);
    const first = await serve(stop.decorate);
    const jobId = await first.start({ format: 'json', rows: newRows(1000) });
    await until('the third batch', () => stop.state.silent);
    await first.kill();

    const second = await serve();
    expect(await second.progress(jobId)).toMatchObject({ status: 'running', processed: 400, undoable: false });
    expect((await second.undo(jobId))._status).toBe(422);

    later(IMPORT_JOB_STALE_MS);
    const ended = await second.progress(jobId);
    expect(ended).toMatchObject({
      status: 'failed', code: IMPORT_JOB_INTERRUPTED, processed: 400, total: 1000, created: 400, undoable: true,
    });
    expect(ended.completedAt).toBeTruthy();
    expect(ended.error).toContain('400 of 1000');
    expect(ImportJobProgressSchema.parse(ended).code).toBe(IMPORT_JOB_INTERRUPTED);
    // The report route answers the same ending, and has no row report to show.
    expect(await second.results(jobId)).toMatchObject({ status: 'failed', results: [] });

    // The batch that was named and never written is not a failure of the undo.
    expect(await second.undone(jobId)).toMatchObject({ success: true, deleted: 400, failed: 0 });
    expect(await second.tasks()).toHaveLength(0);
    expect((await second.progress(jobId)).revertedAt).toBeTruthy();
  });

  it('undo removes the batch that was stored just before the server went away', async () => {
    const stop = goesSilent('bulkCreate', 2, true);
    const first = await serve(stop.decorate);
    const jobId = await first.start({ format: 'json', rows: newRows(600) });
    await until('the second batch', () => stop.state.silent);
    await first.kill();

    const second = await serve();
    // The job only knows of the first batch; both are stored.
    expect(await second.tasks()).toHaveLength(400);
    later(IMPORT_JOB_LOST_MS); // nobody looked for a while: the first read ends it
    expect(await second.progress(jobId)).toMatchObject({ status: 'failed', created: 200, undoable: true });
    expect(await second.undone(jobId)).toMatchObject({ success: true, deleted: 400, failed: 0 });
    expect(await second.tasks()).toHaveLength(0);
  });

  /** 400 tasks are updated by an import whose server goes away in the 301st, then the job is read by another. */
  async function cutOffUpdate() {
    const stop = goesSilent('update', 301);
    const first = await serve(stop.decorate);
    const ids = Array.from({ length: 400 }, (_, i) => `k${i}`);
    await first.protocol.createManyData({ object: 'task', records: ids.map((id) => ({ id, title: 'before', score: 1 })) });
    const jobId = await first.start({
      format: 'json', writeMode: 'update', matchFields: ['id'], rows: ids.map((id) => ({ id, title: 'after' })),
    });
    await until('the 301st update', () => stop.state.silent);
    await first.kill();
    const second = await serve();
    later(IMPORT_JOB_LOST_MS);
    expect(await second.progress(jobId)).toMatchObject({ status: 'failed', processed: 200, updated: 200, undoable: true });
    return { second, jobId };
  }

  it('undo restores the records it knows it updated, names the rows it cannot vouch for, and does not call the job undone', async () => {
    const { second, jobId } = await cutOffUpdate();
    const undone = await second.undone(jobId);
    expect(undone).toMatchObject({ success: false, restored: 200, failed: 0, failures: [], unrecorded: { fromRow: 201, toRow: 400 } });
    // The 100 updates since the last progress write are the ones it named.
    expect((await second.tasks()).filter((t) => t.title === 'after')).toHaveLength(100);
    // A second undo could not reach them, so none is offered, and nothing says the import is undone.
    const after = await second.progress(jobId);
    expect(after).toMatchObject({ undoable: false });
    expect(ImportJobProgressSchema.strict().parse(after).undo?.unrecorded).toEqual({ fromRow: 201, toRow: 400 });
    expect(after.revertedAt).toBeUndefined();
    expect((await second.undo(jobId))._status).toBe(422);
  });

  it('a refused row keeps the job undoable, and the rows it cannot vouch for stay named', async () => {
    const { second, jobId } = await cutOffUpdate();
    second.engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input?.id === 'k0' || ctx.input?.data?.id === 'k0') throw Object.assign(new Error('locked'), { code: 'RECORD_LOCKED' });
    }, { object: 'task', packageId: 'test' } as any);
    expect(await second.undone(jobId)).toMatchObject({ success: false, restored: 199, failed: 1, unrecorded: { fromRow: 201, toRow: 400 } });
    expect(await second.progress(jobId)).toMatchObject({ undoable: true });
    expect(await second.undone(jobId)).toMatchObject({ success: false, restored: 0, failed: 1, unrecorded: { fromRow: 201, toRow: 400 } });
  });

  it('names the batch whose ids came from the file, which undo must not delete on a guess', async () => {
    const stop = goesSilent('bulkCreate', 2, true);
    const first = await serve(stop.decorate);
    const jobId = await first.start({ format: 'json', rows: Array.from({ length: 600 }, (_, i) => ({ id: `f${i}`, title: `t${i}` })) });
    await until('the second batch', () => stop.state.silent);
    await first.kill();
    const second = await serve();
    later(IMPORT_JOB_LOST_MS);
    await second.progress(jobId);
    expect(await second.undone(jobId)).toMatchObject({ success: false, deleted: 200, unrecorded: { fromRow: 201, toRow: 400 } });
    expect(await second.tasks()).toHaveLength(200);
  });

  // The stored row is all an undo has, so no row goes past one that was not stored.
  it.each([
    ['creates no batch until its ids are', { rows: newRows(600) }, 'bulkCreate', 1, 1],
    ['updates no row until the progress before it is', {
      writeMode: 'update', matchFields: ['id'], rows: Array.from({ length: 400 }, (_, i) => ({ id: `k${i}`, title: 'after' })),
    }, 'update', 200, 200],
  ])('⭐ while the job row cannot be stored, the worker %s', async (_what, body, op, breaksAt, held) => {
    let writes = 0;
    let broken = false;
    const runs = await serve((driver) => {
      const original = driver[op].bind(driver);
      driver[op] = async (object: string, ...rest: any[]) => {
        if (object === 'task' && ++writes === breaksAt) broken = true;
        return original(object, ...rest);
      };
    });
    if (op === 'update') await runs.engine.insert('task', body.rows.map(({ id }: any) => ({ id, title: 'before' })));
    writes = 0;
    broken = false;
    let refused = 0;
    const updateData = runs.protocol.updateData.bind(runs.protocol);
    runs.protocol.updateData = async (request: any) => {
      if (broken && request.object === 'sys_import_job') { refused++; throw new Error('connection reset'); }
      return updateData(request);
    };
    const jobId = await runs.start({ format: 'json', ...body });
    await until('a refused write of the job row', () => refused > 0);
    await tick(100);
    expect(writes).toBe(held);
    broken = false;
    await until('the end of the job', async () => (await runs.progress(jobId)).status !== 'running');
    expect(await runs.progress(jobId)).toMatchObject({ status: 'succeeded', processed: body.rows.length, undoable: true });
  });

  it('is ended by the history list too, which then answers a status filter by the new status', async () => {
    const stop = goesSilent('bulkCreate', 2);
    const first = await serve(stop.decorate);
    const jobId = await first.start({ format: 'json', rows: newRows(400) });
    await until('the second batch', () => stop.state.silent);
    await first.kill();

    const second = await serve();
    expect(await second.list({ status: 'running' })).toHaveLength(1);
    later(IMPORT_JOB_STALE_MS);
    expect(await second.list({ status: 'running' })).toHaveLength(0);
    const [job] = await second.list();
    expect(job).toMatchObject({ jobId, status: 'failed', processed: 200, undoable: true });
    expect(ImportJobSummarySchema.safeParse(job).success).toBe(true);
  });

  it('a cancelled job is undoable once its worker has stopped or is gone, never while it may still write', async () => {
    const stop = goesSilent('bulkCreate', 2);
    const first = await serve(stop.decorate);
    const jobId = await first.start({ format: 'json', rows: newRows(600) });
    await until('the second batch', () => stop.state.silent);
    expect((await first.cancel(jobId))._json).toMatchObject({ success: true });
    const cancelled = await first.progress(jobId);
    expect(cancelled).toMatchObject({ status: 'cancelled', undoable: false });
    expect(cancelled.completedAt).toBeUndefined();
    expect((await first.undo(jobId))._status).toBe(422);
    await first.kill();

    const second = await serve();
    later(IMPORT_JOB_LOST_MS);
    const ended = await second.progress(jobId);
    // The caller's cancel stands: not `failed`, and no interruption named.
    expect(ended).toMatchObject({ status: 'cancelled', created: 200, undoable: true });
    expect(ended.code).toBeUndefined();
    expect(ended.completedAt).toBeTruthy();
    expect(await second.undone(jobId)).toMatchObject({ success: true, deleted: 200, failed: 0 });
  });
});

describe('an import another server is still running', () => {
  it.each([
    ['repeating its first', 'running', { created: 0, processed: 0, undoable: false }],
    ['repeating its last', 'succeeded', { created: 400, processed: 400, undoable: true }],
  ])('⭐ keeps a cancel that another server stored while the worker was %s write', async (_which, status, ended) => {
    const runs = await serve();
    const other = await serve();
    let cancelled: Promise<any> | undefined;
    const updateData = runs.protocol.updateData.bind(runs.protocol);
    runs.protocol.updateData = async (request: any) => {
      if (request.object === 'sys_import_job' && request.data.status === status && !cancelled) {
        cancelled = other.cancel(request.id);
        await cancelled;
        throw new Error('connection reset');
      }
      return updateData(request);
    };
    const jobId = await runs.start({ format: 'json', rows: newRows(400) });
    await until('the end of the job', async () => !!(await other.progress(jobId)).completedAt);
    expect((await cancelled)._json).toMatchObject({ success: true });
    expect(await other.progress(jobId)).toMatchObject({ status: 'cancelled', ...ended });
    expect(await runs.tasks()).toHaveLength(ended.created);
  });

  it.each([['the caller may read jobs', false], ['the caller may not read jobs', true]])(
    '⭐ does not start a job that another server cancelled before the first write: %s', async (_who, hidden) => {
      const runs = await serve();
      const other = await serve();
      if (hidden) hideJobs(runs);
      const findData = runs.protocol.findData.bind(runs.protocol);
      let cancelled = false;
      runs.protocol.findData = async (request: any) => {
        if (request.object === 'sys_import_job' && !cancelled) {
          cancelled = true;
          await other.cancel(request.query.where.id);
        }
        return findData(request);
      };
      const jobId = await runs.start({ format: 'json', rows: newRows(3) });
      await until('the end of the job', async () => !!(await other.row(jobId)).completed_at);
      const row = await other.row(jobId);
      expect(row).toMatchObject({ status: 'cancelled', processed_rows: 0 });
      expect(row.started_at ?? null).toBeNull();
      expect(await runs.tasks()).toHaveLength(0);
    });

  it.each([['at its next checkpoint', 200, 200], ['in its last write', 400, 400]])(
    '⭐ keeps the cancel another server stored while it ran, for a caller who may not read jobs: %s', async (_when, after, processed) => {
      const runs = await serve();
      const other = await serve();
      hideJobs(runs);
      let written = 0;
      const insertMany = runs.protocol.insertManyData.bind(runs.protocol);
      runs.protocol.insertManyData = async (request: any) => {
        const answer = await insertMany(request);
        written += request.records.length;
        if (written === after) await other.cancel((await other.list())[0].jobId);
        return answer;
      };
      const jobId = await runs.start({ format: 'json', rows: newRows(400) });
      await until('the end of the job', async () => !!(await other.row(jobId)).completed_at);
      expect(await other.row(jobId)).toMatchObject({ status: 'cancelled', processed_rows: processed });
      expect(await runs.tasks()).toHaveLength(processed);
    });

  it('runs the job of a caller who may not read jobs', async () => {
    const runs = await serve();
    hideJobs(runs);
    const jobId = await runs.start({ format: 'json', rows: newRows(3) });
    await until('the end of the job', async () => !!(await runs.row(jobId)).completed_at);
    expect(await runs.row(jobId)).toMatchObject({ status: 'succeeded', processed_rows: 3 });
  });

  it('⭐ leaves the job to an undo that ran while the worker was repeating a last write that had been stored', async () => {
    const runs = await serve();
    const other = await serve();
    let undone: any;
    const updateData = runs.protocol.updateData.bind(runs.protocol);
    runs.protocol.updateData = async (request: any) => {
      const answer = await updateData(request);
      if (request.object === 'sys_import_job' && request.data.status === 'succeeded' && !undone) {
        // Stored, and undone but for one record that refuses, before its answer is lost.
        const deleteData = other.protocol.deleteData.bind(other.protocol);
        let refused = false;
        other.protocol.deleteData = async (r: any) => {
          if (!refused) { refused = true; throw new Error('locked'); }
          return deleteData(r);
        };
        await other.undone(request.id);
        undone = await other.row(request.id);
        throw new Error('connection reset');
      }
      return answer;
    };
    const jobId = await runs.start({ format: 'json', rows: newRows(400) });
    await until('the undo', async () => !!undone);
    await tick(1500);
    expect(await other.tasks()).toHaveLength(1);
    expect(await other.row(jobId)).toEqual(undone);
    expect(await other.undone(jobId)).toMatchObject({ success: true, deleted: 1 });
  });

  it('is not ended, however long one of its writes takes', async () => {
    const stop = goesSilent('bulkCreate', 2, true);
    const runs = await serve(stop.decorate);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.now() });
    const jobId = await runs.start({ format: 'json', rows: newRows(600) });
    await until('the second batch', () => stop.state.silent);

    const reads = await serve();
    for (let passed = 0; passed <= 2 * IMPORT_JOB_STALE_MS; passed += IMPORT_JOB_HEARTBEAT_MS) {
      const before = (await reads.row(jobId)).updated_at;
      vi.advanceTimersByTime(IMPORT_JOB_HEARTBEAT_MS);
      await until('the heartbeat', async () => (await reads.row(jobId)).updated_at !== before);
      expect((await reads.progress(jobId)).status).toBe('running');
    }

    stop.state.release();
    await until('the end of the job', async () => (await reads.progress(jobId)).status !== 'running');
    const done = await reads.progress(jobId);
    expect(done).toMatchObject({ status: 'succeeded', processed: 600, created: 600, undoable: true });
    expect(done.code).toBeUndefined();
    // Every batch was confirmed, so the stored log names none as pending.
    const log = (await reads.row(jobId)).undo_log;
    const stored = typeof log === 'string' ? JSON.parse(log) : log;
    expect(stored.created).toHaveLength(600);
    expect(stored.pending).toBeUndefined();
  });

  it('is not ended because the clocks of the two servers are minutes apart', async () => {
    const stop = goesSilent('bulkCreate', 2, true);
    const runs = await serve(stop.decorate);
    const jobId = await runs.start({ format: 'json', rows: newRows(600) });
    await until('the second batch', () => stop.state.silent);
    const reads = await serve();
    clocksApart(IMPORT_JOB_LOST_MS - 60_000);
    for (let i = 0; i < 3; i++) expect((await reads.progress(jobId)).status).toBe('running');
    expect((await reads.list({ status: 'running' }))).toHaveLength(1);
    stop.state.release();
    await until('the end of the job', async () => (await reads.row(jobId)).status !== 'running');
    expect((await reads.progress(jobId)).status).toBe('succeeded');
  });

  /** 1,000 rows, the process frozen in its second batch for `ms`; no heartbeat fires. */
  async function frozen(ms: number) {
    const stop = goesSilent('bulkCreate', 2, true);
    const runs = await serve(stop.decorate);
    const jobId = await runs.start({ format: 'json', rows: newRows(1000) });
    await until('the second batch', () => stop.state.silent);
    const reads = await serve();
    expect((await reads.progress(jobId)).status).toBe('running');
    later(ms);
    return { reads, jobId, release: stop.state.release };
  }

  it('a worker that comes back to a job already ended writes no further row, and the job keeps the ending with everything it wrote', async () => {
    const { reads, jobId, release } = await frozen(IMPORT_JOB_STALE_MS);
    expect(await reads.progress(jobId)).toMatchObject({ status: 'failed', processed: 200 });
    release();
    await until('the last write', async () => (await reads.progress(jobId)).processed === 400);
    await tick(50);
    expect(await reads.progress(jobId)).toMatchObject({ status: 'failed', code: IMPORT_JOB_INTERRUPTED, processed: 400, undoable: true });
    expect(await reads.tasks()).toHaveLength(400);
    expect(await reads.undone(jobId)).toMatchObject({ success: true, deleted: 400 });
  });

  it('a worker that lost its lease stops before any reader ends the job, and ends it itself', async () => {
    const { reads, jobId, release } = await frozen(IMPORT_JOB_LEASE_MS);
    expect((await reads.progress(jobId)).status).toBe('running');
    release();
    await until('the ending', async () => (await reads.row(jobId)).status !== 'running');
    const ended = await reads.progress(jobId);
    expect(ended).toMatchObject({ status: 'failed', code: IMPORT_JOB_INTERRUPTED, processed: 400, created: 400, undoable: true });
    expect(ended.error).toContain('400 of 1000');
    expect(await reads.tasks()).toHaveLength(400);
  });

  it('a worker that comes back after the undo writes nothing: no row, and not the job', async () => {
    const { reads, jobId, release } = await frozen(IMPORT_JOB_STALE_MS);
    await reads.progress(jobId);
    expect(await reads.undone(jobId)).toMatchObject({ success: true, deleted: 400 });
    const undone = await reads.row(jobId);
    release();
    await tick(100);
    expect(await reads.tasks()).toHaveLength(0);
    expect(await reads.row(jobId)).toEqual(undone);
  });
});

/** [#45260] The undo runs in the background, on the same file and under the same rules as the import. */
describe('an undo that outlasts its request', () => {
  const ROWS = 60;
  /** A finished import of {@link ROWS} new tasks, whose undo stops answering at delete number `from`. */
  async function imported(from: number, lands = false) {
    const stop = goesSilent('delete', from, lands);
    const first = await serve(stop.decorate);
    const jobId = await first.start({ format: 'json', rows: newRows(ROWS) });
    await until('the end of the import', async () => (await first.progress(jobId)).status === 'succeeded');
    return { first, jobId, stop: stop.state };
  }
  const undoOf = async (server: any, jobId: string) => {
    const log = (await server.row(jobId)).undo_log;
    return typeof log === 'string' ? JSON.parse(log) : log;
  };

  it('is answered while it runs, shows how far it is, starts once, and tells how it ended', async () => {
    const { first, jobId, stop } = await imported(41);
    const [kept] = await first.tasks();
    first.engine.registerHook('beforeDelete', async (ctx: any) => {
      if (ctx.input?.id === kept.id) throw Object.assign(new Error('locked'), { code: 'RECORD_LOCKED' });
    }, { object: 'task', packageId: 'test' } as any);

    const started = Date.now();
    const answer = (await first.undo(jobId))._json;
    expect(Date.now() - started).toBeLessThan(IMPORT_UNDO_ANSWER_MS + 2000);
    expect(answer).toMatchObject({ success: false, running: true, restored: 0 });
    expect(UndoImportJobResponseSchema.strict().safeParse(answer).success).toBe(true);
    // How far it is by then depends on the machine; it goes on to the delete that does not answer.
    await until('the 41st delete', () => stop.silent);

    const progress = await first.progress(jobId);
    expect(progress).toMatchObject({ undoable: false, undo: { state: 'running', total: ROWS, processed: IMPORT_UNDO_PROGRESS_EVERY } });
    expect(progress.undo.failures).toBeUndefined();
    expect(ImportJobProgressSchema.strict().safeParse(progress).success).toBe(true);
    const [listed] = await first.list();
    expect(listed).toMatchObject({ undoable: false, undo: { state: 'running', total: ROWS } });
    expect(ImportJobSummarySchema.strict().safeParse(listed).success).toBe(true);

    // A second request, on this server or another, starts nothing.
    const other = await serve();
    expect((await other.undo(jobId))._json).toMatchObject({ success: false, running: true });
    // The refused row never reached the driver, so 40 deletes answered.
    expect(await other.tasks()).toHaveLength(ROWS - 40);

    stop.release();
    await until('the end of the undo', async () => (await other.progress(jobId)).undo.state !== 'running');
    const ended = await other.progress(jobId);
    expect(ended).toMatchObject({
      undoable: true,
      undo: { state: 'finished', processed: ROWS, deleted: ROWS - 1, failed: 1, failures: [{ id: kept.id, action: 'delete' }] },
    });
    expect(ended.revertedAt).toBeUndefined();
    expect(await other.tasks()).toHaveLength(1);
    // What remains is undone as before.
    expect(await other.undone(jobId)).toMatchObject({ success: true, deleted: 1, failed: 0 });
    expect((await other.progress(jobId)).revertedAt).toBeTruthy();
  });

  it.each([
    ['before', false, 40],
    ['after', true, 41],
  ])('⭐ cut off %s a delete was stored, can be run again and reverts every row with no false failure', async (_when, lands, gone) => {
    const { first, jobId, stop } = await imported(41, lands);
    void first.undo(jobId);
    await until('the 41st delete', () => stop.silent);
    await first.kill();

    const second = await serve();
    expect(await second.tasks()).toHaveLength(ROWS - gone);
    // Its server may still be there, so nothing is started beside it yet.
    expect((await second.undo(jobId))._json).toMatchObject({ success: false, running: true });
    later(IMPORT_JOB_STALE_MS);
    expect((await second.list())[0]).toMatchObject({ undoable: true, undo: { state: 'interrupted', processed: IMPORT_UNDO_PROGRESS_EVERY } });
    expect(ImportJobProgressSchema.strict().safeParse(await second.progress(jobId)).success).toBe(true);

    expect(await second.undone(jobId)).toMatchObject({ success: true, deleted: ROWS - gone, failed: 0, failures: [] });
    expect(await second.tasks()).toHaveLength(0);
    // Only the rows not recorded as reverted were tried again.
    expect(await second.progress(jobId)).toMatchObject({ undoable: false, undo: { state: 'finished', total: ROWS - IMPORT_UNDO_PROGRESS_EVERY } });
    expect((await second.progress(jobId)).revertedAt).toBeTruthy();
  });

  it('a record somebody else deleted since the import is undone, not a failure', async () => {
    const { first, jobId } = await imported(Infinity);
    const [gone] = await first.tasks();
    await first.protocol.deleteData({ object: 'task', id: gone.id });
    expect(await first.undone(jobId)).toMatchObject({ success: true, deleted: ROWS - 1, failed: 0, failures: [] });
    expect((await first.progress(jobId)).revertedAt).toBeTruthy();
  });

  it('cut off between its last row and its ending, reads as undone', async () => {
    const { first, jobId } = await imported(Infinity);
    const row = await first.row(jobId);
    const undo = { runId: 'u', state: 'running', startedAt: row.created_at, total: ROWS, processed: ROWS, deleted: ROWS, restored: 0 };
    await first.engine.update('sys_import_job', { undo_log: { created: [], updated: [], failures: [], undo } }, { where: { id: jobId }, context: { isSystem: true } } as any);
    later(IMPORT_JOB_LOST_MS);
    const ended = await first.progress(jobId);
    expect(ended).toMatchObject({ undoable: false, undo: { state: 'finished' } });
    expect(ended.revertedAt).toBeTruthy();
  });

  it('⭐ lets the server answer others between two rows, on a driver that never waits', async () => {
    const { first, jobId } = await imported(Infinity);
    // What better-sqlite3 does: every write is over before its promise is awaited.
    first.protocol.deleteData = async ({ object, id }: any) => ({ object, id, success: true });
    let turns = 0;
    let over = false;
    const turn = () => { if (!over) { turns++; setImmediate(turn); } };
    setImmediate(turn);
    expect(await first.undone(jobId)).toMatchObject({ success: true, deleted: ROWS });
    over = true;
    expect(turns).toBeGreaterThanOrEqual(ROWS);
  });

  it('⭐ two requests at once start one undo', async () => {
    const { first, jobId } = await imported(Infinity);
    const other = await serve();
    let deletes = 0;
    for (const server of [first, other]) {
      const deleteData = server.protocol.deleteData.bind(server.protocol);
      server.protocol.deleteData = async (r: any) => { deletes++; await tick(1); return deleteData(r); };
    }
    const answers = (await Promise.all([first.undo(jobId), other.undo(jobId)])).map((res) => res._json);
    // The request that started none is told of the other's, which may be running still.
    expect(answers.find((a) => a.running)).toMatchObject({ success: false, failures: [] });
    await until('the end of the undo', async () => (await other.progress(jobId)).undo.state !== 'running');
    expect((await other.progress(jobId)).undo).toMatchObject({ state: 'finished', deleted: ROWS, failed: 0 });
    expect(deletes).toBe(ROWS);
  });

  it('⭐ goes no further than what it could store, and an undo that lost its row leaves it to the next', async () => {
    const { first, jobId } = await imported(Infinity);
    const other = await serve();
    let broken = false;
    let refused = 0;
    const updateData = first.protocol.updateData.bind(first.protocol);
    first.protocol.updateData = async (request: any) => {
      if (broken && request.object === 'sys_import_job') { refused++; throw new Error('connection reset'); }
      const answer = await updateData(request);
      broken = request.object === 'sys_import_job'; // the claim is stored, nothing after it
      return answer;
    };
    void first.undo(jobId);
    await until('a write that was refused', () => refused > 0);
    await tick(100);
    expect(await other.tasks()).toHaveLength(ROWS - IMPORT_UNDO_PROGRESS_EVERY);

    later(IMPORT_JOB_LOST_MS);
    expect(await other.progress(jobId)).toMatchObject({ undoable: true, undo: { state: 'interrupted', processed: 0 } });
    expect(await other.undone(jobId)).toMatchObject({ success: true, deleted: ROWS - IMPORT_UNDO_PROGRESS_EVERY, failed: 0 });
    const undone = await other.row(jobId);
    broken = false;
    await tick(2500); // past its next try
    expect(await other.row(jobId)).toEqual(undone);
    expect((await undoOf(other, jobId)).undo.state).toBe('finished');
  });
});

describe('settleImportJob', () => {
  const running = (updated_at: unknown = new Date().toISOString()) => ({ id: 'j', status: 'running', processed_rows: 1, total_rows: 2, updated_at });

  it('a job that moved while it was judged is not ended: the version it judged rides the write', async () => {
    const stale = running();
    const watch = new ImportJobWatch();
    watch.isAbandoned(stale);
    later(IMPORT_JOB_STALE_MS);
    const moved = running();
    const update = vi.fn(async (..._args: unknown[]) => { throw Object.assign(new Error('moved'), { code: 'CONCURRENT_UPDATE' }); });
    expect(await settleImportJob(stale, { update, load: async () => moved }, watch)).toBe(moved);
    expect(update.mock.calls[0][2]).toBe(stale.updated_at);
  });

  it('counts from the first sight of the row as it stands, and starts again when it moves', () => {
    const watch = new ImportJobWatch();
    const row = running();
    expect(watch.isAbandoned(row)).toBe(false);
    later(IMPORT_JOB_STALE_MS - 1000);
    // A Date and a text timestamp read alike.
    expect(watch.isAbandoned({ ...row, updated_at: new Date(row.updated_at as string) })).toBe(false);
    later(1000);
    expect(watch.isAbandoned(row)).toBe(true);
    const moved = running();
    expect(watch.isAbandoned(moved)).toBe(false);
    later(IMPORT_JOB_STALE_MS);
    expect(watch.isAbandoned(moved)).toBe(true);
  });

  it('never judges a finished job, or a row without a timestamp', () => {
    const watch = new ImportJobWatch();
    const old = running(new Date(Date.now() - IMPORT_JOB_LOST_MS).toISOString());
    expect(watch.isAbandoned(old)).toBe(true);
    expect(watch.isAbandoned({ ...old, updated_at: null })).toBe(false);
    for (const status of ['succeeded', 'failed']) expect(watch.isAbandoned({ ...old, status })).toBe(false);
    expect(watch.isAbandoned({ ...old, status: 'cancelled', completed_at: old.updated_at })).toBe(false);
  });
});

describe('ImportJobWriter', () => {
  it('writes in order, one at a time, and a job that keeps no undo log stores none', async () => {
    const written: any[] = [];
    let writing = 0;
    const write = async (data: any) => {
      expect(++writing).toBe(1);
      await tick(written.length === 0 ? 20 : 0);
      written.push(data);
      writing--;
      return true;
    };
    const job = new ImportJobWriter(write, false);
    await Promise.all([job.patch({ n: 1 }), job.announceCreates(['a'], false), job.patch({ n: 2 })]);
    expect(written).toEqual([{ n: 1 }, {}, { n: 2 }]);
  });

  it('keeps its lease by the writes that were stored, loses it for good, and then writes nothing', async () => {
    let stored = true;
    const written: any[] = [];
    const job = new ImportJobWriter(async (data) => { written.push(data); return stored; }, false);
    later(IMPORT_JOB_LEASE_MS - 1000);
    await job.patch({ n: 1 });
    stored = false;
    later(IMPORT_JOB_LEASE_MS - 1000);
    const refused = job.patch({ n: 2 }); // not stored: it renews nothing
    await until('the first try', () => written.length === 2);
    expect(job.lost).toBe(false);
    later(1000);
    expect(job.lost).toBe(true);
    stored = true;
    expect(await refused).toBe(false); // not tried again once the lease is lost
    expect(await job.patch({ n: 3 })).toBe(false);
    expect(written).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('⭐ repeats a write that failed until it is stored, and answers only then', async () => {
    const answers = [false, false, true];
    const job = new ImportJobWriter(async () => answers.shift()!, false);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let answered: boolean | undefined;
    const patched = job.patch({ n: 1 }).then((stored) => { answered = stored; });
    for (const wait of [IMPORT_JOB_RETRY_MS, 2 * IMPORT_JOB_RETRY_MS]) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(answered).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
    }
    await patched;
    expect(answered).toBe(true);
    expect(answers).toEqual([]);
  });
});
