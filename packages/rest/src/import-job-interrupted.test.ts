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
import { ImportJobProgressSchema, ImportJobSummarySchema } from '@objectstack/spec/api';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';
import {
  IMPORT_JOB_HEARTBEAT_MS, IMPORT_JOB_INTERRUPTED, IMPORT_JOB_STALE_MS, ImportJobWriter,
  isImportJobAbandoned, settleImportJob,
} from './import-job-lifetime.js';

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
  dir = mkdtempSync(join(tmpdir(), 'import-job-'));
  file = join(dir, 'data.db');
});
afterEach(async () => {
  vi.useRealTimers();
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
  const orgs = await engine.find('sys_organization', { where: {} } as any).catch(() => []);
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
  return {
    engine, protocol,
    start: async (body: any): Promise<string> => (await call('POST', ':object/import/jobs', { params: { object: 'task' }, body }))._json.jobId,
    progress: async (jobId: string) => (await call('GET', 'import/jobs/:jobId', { params: { jobId } }))._json,
    results: async (jobId: string) => (await call('GET', 'import/jobs/:jobId/results', { params: { jobId } }))._json,
    list: async (query: any = {}) => (await call('GET', 'import/jobs', { params: {}, query }))._json.jobs,
    cancel: (jobId: string) => call('POST', 'import/jobs/:jobId/cancel', { params: { jobId } }),
    undo: (jobId: string) => call('POST', 'import/jobs/:jobId/undo', { params: { jobId } }),
    tasks: () => engine.find('task', { where: {} } as any) as Promise<any[]>,
    row: async (jobId: string) => (await engine.find('sys_import_job', { where: { id: jobId } } as any) as any[])[0],
    /** The process goes away. */
    kill: async () => { live.splice(live.indexOf(engine), 1); await engine.destroy(); },
  };
}

/** Task writes stop answering from write number `from` on; `lands` lets that write commit first. */
function goesSilent(op: 'bulkCreate' | 'update', from: number, lands = false) {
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
/** The clock moves; timers keep running in real time. */
const later = (ms: number) => { const now = Date.now(); vi.useFakeTimers({ toFake: ['Date'], now: now + ms }); };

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
    const undone = await second.undo(jobId);
    expect(undone._json).toMatchObject({ success: true, deleted: 400, failed: 0 });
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
    later(IMPORT_JOB_STALE_MS);
    expect(await second.progress(jobId)).toMatchObject({ status: 'failed', created: 200, undoable: true });
    expect((await second.undo(jobId))._json).toMatchObject({ success: true, deleted: 400, failed: 0 });
    expect(await second.tasks()).toHaveLength(0);
  });

  it('undo restores the records it had updated', async () => {
    const stop = goesSilent('update', 301);
    const first = await serve(stop.decorate);
    const ids = Array.from({ length: 400 }, (_, i) => `k${i}`);
    await first.protocol.createManyData({ object: 'task', records: ids.map((id) => ({ id, title: 'before', score: 1 })) } as any);
    const jobId = await first.start({
      format: 'json', writeMode: 'update', matchFields: ['id'], rows: ids.map((id) => ({ id, title: 'after' })),
    });
    await until('the 301st update', () => stop.state.silent);
    await first.kill();

    const second = await serve();
    later(IMPORT_JOB_STALE_MS);
    expect(await second.progress(jobId)).toMatchObject({ status: 'failed', processed: 200, updated: 200, undoable: true });
    expect((await second.undo(jobId))._json).toMatchObject({ success: true, restored: 200, failed: 0 });
    // Known limit: the 100 updates since the last write of the job row are not in its undo log.
    const titles = (await second.tasks()).map((t) => t.title);
    expect(titles.filter((t) => t === 'after')).toHaveLength(100);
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
    later(IMPORT_JOB_STALE_MS);
    const ended = await second.progress(jobId);
    // The caller's cancel stands: not `failed`, and no interruption named.
    expect(ended).toMatchObject({ status: 'cancelled', created: 200, undoable: true });
    expect(ended.code).toBeUndefined();
    expect(ended.completedAt).toBeTruthy();
    expect((await second.undo(jobId))._json).toMatchObject({ success: true, deleted: 200, failed: 0 });
  });
});

describe('an import another server is still running', () => {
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

  it('a worker that comes back to a job already ended stops, and the job keeps the ending with everything it wrote', async () => {
    const stop = goesSilent('bulkCreate', 2, true);
    const runs = await serve(stop.decorate);
    const jobId = await runs.start({ format: 'json', rows: newRows(1000) });
    await until('the second batch', () => stop.state.silent);
    const reads = await serve();
    later(IMPORT_JOB_STALE_MS); // no heartbeat fires: the process was frozen
    expect((await reads.progress(jobId)).status).toBe('failed');

    stop.state.release();
    await until('the last write', async () => (await reads.progress(jobId)).processed === 400);
    await tick(50);
    expect(await reads.progress(jobId)).toMatchObject({ status: 'failed', code: IMPORT_JOB_INTERRUPTED, processed: 400, undoable: true });
    expect(await reads.tasks()).toHaveLength(400);
    expect((await reads.undo(jobId))._json).toMatchObject({ success: true, deleted: 400 });
  });
});

describe('settleImportJob', () => {
  const stale = { id: 'j', status: 'running', processed_rows: 1, total_rows: 2, updated_at: new Date(Date.now() - IMPORT_JOB_STALE_MS).toISOString() };

  it('a job that moved while it was judged is not ended: the version it judged rides the write', async () => {
    const moved = { ...stale, updated_at: new Date().toISOString() };
    const update = vi.fn(async (..._args: unknown[]) => { throw Object.assign(new Error('moved'), { code: 'CONCURRENT_UPDATE' }); });
    expect(await settleImportJob(stale, { update, load: async () => moved })).toBe(moved);
    expect(update.mock.calls[0][2]).toBe(stale.updated_at);
  });

  it('judges a Date and a text timestamp alike, and never a finished job or a row without one', () => {
    expect(isImportJobAbandoned(stale)).toBe(true);
    expect(isImportJobAbandoned({ ...stale, updated_at: new Date(stale.updated_at) })).toBe(true);
    expect(isImportJobAbandoned({ ...stale, updated_at: null })).toBe(false);
    for (const status of ['succeeded', 'failed']) expect(isImportJobAbandoned({ ...stale, status })).toBe(false);
    expect(isImportJobAbandoned({ ...stale, status: 'cancelled', completed_at: stale.updated_at })).toBe(false);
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
    };
    const job = new ImportJobWriter(write, false);
    await Promise.all([job.patch({ n: 1 }), job.announceCreates(['a']), job.patch({ n: 2 })]);
    expect(written).toEqual([{ n: 1 }, {}, { n: 2 }]);
  });
});
