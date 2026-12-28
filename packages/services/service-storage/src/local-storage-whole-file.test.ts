// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A file appears under its key only when it is whole.
//
// `LocalStorageAdapter` puts every write together under a temporary name and
// renames it, so a write that breaks off leaves neither a cut file under the key
// nor its temporary one, its error reaches the caller, and what stood under the
// name before still stands. Driven through the storage routes, because the
// answer, the session's status and a second completion are theirs.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import type { WriteStream } from 'node:fs';

/** One fault of the writing side, armed per case and disarmed by the case. */
const disk = vi.hoisted(() => ({
  /** Fails the stream write that would pass this many bytes. */
  streamBytesLeft: undefined as number | undefined,
  /** Opens a write stream's file this many milliseconds late. */
  openDelay: 0,
  /** Fails the close of a write stream. */
  failClose: false,
  /** `writeFile` of a Buffer writes half of it, then fails. */
  cutWriteFile: false,
  /** Errors a stream emitted with no listener. */
  unheard: [] as unknown[],
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  type Done = (err: Error | null, n?: number, data?: unknown) => void;
  const takes = (bytes: number): boolean => {
    if (disk.streamBytesLeft === undefined) return true;
    disk.streamBytesLeft -= bytes;
    return disk.streamBytesLeft >= 0;
  };
  const streamFs = {
    open(...args: unknown[]) {
      setTimeout(() => (actual.open as (...a: unknown[]) => void)(...args), disk.openDelay);
    },
    write(fd: number, data: Buffer, offset: number, length: number, position: number | null, done: Done) {
      if (!takes(length)) { setImmediate(() => done(full())); return; }
      actual.write(fd, data, offset, length, position, done as never);
    },
    writev(fd: number, data: Buffer[], position: number | null, done: Done) {
      if (!takes(data.reduce((n, b) => n + b.byteLength, 0))) { setImmediate(() => done(full())); return; }
      actual.writev(fd, data, position, done as never);
    },
    close(fd: number, done: (err: Error | null) => void) {
      actual.close(fd, (err) => done(disk.failClose ? full() : (err ?? null)));
    },
  };
  return {
    ...actual,
    createWriteStream(path: string, options?: object) {
      const stream: WriteStream = actual.createWriteStream(path, { ...options, fs: streamFs } as never);
      const emit = stream.emit.bind(stream) as (event: string, ...args: unknown[]) => boolean;
      // Recorded, so every case can assert there was none.
      (stream as { emit: typeof emit }).emit = (event, ...args) => {
        if (event === 'error' && stream.listenerCount('error') === 0) {
          disk.unheard.push(args[0]);
          return false;
        }
        return emit(event, ...args);
      };
      return stream;
    },
    promises: {
      ...actual.promises,
      async writeFile(path: string, data: unknown, ...rest: unknown[]) {
        if (disk.cutWriteFile && Buffer.isBuffer(data)) {
          await actual.promises.writeFile(path, data.subarray(0, data.byteLength >> 1));
          throw full();
        }
        return actual.promises.writeFile(path, data as never, ...(rest as []));
      },
    },
  };
});

import { LocalStorageAdapter } from './local-storage-adapter.js';
import { createUploadSessionReapGuard } from './attachment-lifecycle.js';
import { StorageMetadataStore } from './metadata-store.js';
import { registerStorageRoutes } from './storage-routes.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const BASE = '/api/v1/storage';
/** The chunk size the init door floors every upload at (5 MiB). */
const CHUNK_SIZE = 5 * 1024 * 1024;
const FIRST = Buffer.alloc(CHUNK_SIZE, 'a');
const LAST = Buffer.alloc(1000, 'b');
const WHOLE = Buffer.concat([FIRST, LAST]);

type Res = IHttpResponse & { _status: number; _json: any };

describe('LocalStorageAdapter: a file appears under its key only when it is whole', () => {
  let rootDir: string;
  let adapter: LocalStorageAdapter;
  let store: StorageMetadataStore;
  let routes: Map<string, RouteHandler>;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(join(tmpdir(), 'os-whole-file-'));
    adapter = new LocalStorageAdapter({ rootDir, signingSecret: 'test-secret' });
    store = new StorageMetadataStore(null);
    routes = new Map();
    const on = (method: string) => (path: string, handler: RouteHandler) => { routes.set(`${method} ${path}`, handler); };
    registerStorageRoutes(
      { get: on('GET'), post: on('POST'), put: on('PUT'), delete: on('DELETE'), patch: on('PATCH'), use: () => {} } as any,
      adapter,
      store,
      { basePath: BASE },
    );
    disk.unheard = [];
  });

  afterEach(async () => {
    disarm();
    vi.restoreAllMocks();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  function disarm() {
    disk.streamBytesLeft = undefined;
    disk.failClose = false;
    disk.openDelay = 0;
    disk.cutWriteFile = false;
  }

  async function call(route: string, req: Partial<IHttpRequest> & Record<string, unknown>): Promise<Res> {
    const res: any = {
      _status: 200,
      _json: null,
      json(data: any) { res._json = data; },
      send() {},
      status(code: number) { res._status = code; return res; },
      header() { return res; },
    };
    const answered = Promise.resolve(
      routes.get(route)!({ params: {}, query: {}, body: undefined, headers: {}, method: 'POST', path: '/', ...req } as IHttpRequest, res),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silent = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${route} did not answer`)), 3000);
    });
    try {
      await Promise.race([answered, silent]);
    } finally {
      clearTimeout(timer);
    }
    return res;
  }

  async function putChunk(uploadId: string, resumeToken: string, chunkIndex: number, bytes: Buffer): Promise<Res> {
    return call(`PUT ${BASE}/upload/chunked/:uploadId/chunk/:chunkIndex`, {
      params: { uploadId, chunkIndex: String(chunkIndex) },
      headers: { 'x-resume-token': resumeToken },
      rawBody: async () => bytes,
    });
  }

  /** A chunked upload with both chunks stored, ready to complete. */
  async function readyUpload() {
    const init = await call(`POST ${BASE}/upload/chunked`, {
      body: { filename: 'big.bin', mimeType: 'application/octet-stream', totalSize: WHOLE.byteLength },
    });
    expect(init._status, JSON.stringify(init._json)).toBe(200);
    const { uploadId, resumeToken } = init._json.data as { uploadId: string; resumeToken: string };
    const parts: Array<{ chunkIndex: number; eTag: string }> = [];
    for (const [chunkIndex, bytes] of [FIRST, LAST].entries()) {
      const put = await putChunk(uploadId, resumeToken, chunkIndex, bytes);
      expect(put._status, JSON.stringify(put._json)).toBe(200);
      parts.push({ chunkIndex, eTag: put._json.data.eTag });
    }
    const { key } = (await store.getSession(uploadId))!;
    return { uploadId, resumeToken, key, parts };
  }

  const backendIdOf = async (uploadId: string) => (await store.getSession(uploadId))!.backend_upload_id ?? uploadId;

  const complete = (uploadId: string, parts: unknown[]) =>
    call(`POST ${BASE}/upload/chunked/:uploadId/complete`, { params: { uploadId }, body: { uploadId, parts } });

  /** Every file on disk outside the staged parts, temporary ones included. */
  async function filesOutsideParts(): Promise<string[]> {
    const entries = await fs.readdir(rootDir, { recursive: true, withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name).slice(rootDir.length + 1))
      .filter((p) => !p.startsWith('.parts'));
  }

  // Compared with `equals`: a matcher's diff of 5 MiB outlives the test's clock.
  const holds = async (key: string, bytes: Buffer) => (await adapter.download(key)).equals(bytes);

  /** Each way the writing side fails, and how the disk is made well again. */
  const faults: Array<[string, (key: string) => Promise<void>, (key: string) => Promise<void>]> = [
    ['a write in the middle fails', async () => { disk.streamBytesLeft = CHUNK_SIZE / 2; }, async () => {}],
    ['the last write fails', async () => { disk.streamBytesLeft = CHUNK_SIZE; }, async () => {}],
    ['the close fails', async () => { disk.failClose = true; }, async () => {}],
    [
      'the target cannot be written',
      async (key) => { await fs.mkdir(join(rootDir, key), { recursive: true }); },
      async (key) => { await fs.rmdir(join(rootDir, key)); },
    ],
  ];

  it.each(faults)('a completion answers 500, leaves nothing behind and can be sent again: %s', async (_name, breakDisk, mendDisk) => {
    const { uploadId, key, parts } = await readyUpload();

    await breakDisk(key);
    const refused = await complete(uploadId, parts).catch((err: Error) => err);
    expect(disk.unheard, 'an error nothing listened to').toEqual([]);
    expect(refused).not.toBeInstanceOf(Error);
    expect((refused as Res)._status).toBe(500);
    expect((refused as Res)._json.error.code).toBe('INTERNAL');
    const answer = JSON.stringify((refused as Res)._json);
    expect(answer).not.toContain('ENOSPC');
    expect(answer).not.toContain('EISDIR');
    expect(answer).not.toContain(rootDir);
    expect((await store.getSession(uploadId))!.status).toBe('failed');
    expect(await filesOutsideParts()).toEqual([]);

    disarm();
    await mendDisk(key);
    const done = await complete(uploadId, parts);
    expect(done._status, JSON.stringify(done._json)).toBe(200);
    expect(await holds(key, WHOLE)).toBe(true);
    expect(await filesOutsideParts()).toEqual([key]);
    expect((await store.getSession(uploadId))!.status).toBe('completed');
  });

  it('a completion with a chunk that cannot be read leaves nothing behind and can be sent again', async () => {
    const { uploadId, key, parts } = await readyUpload();
    const chunk = join(rootDir, '.parts', await backendIdOf(uploadId), '00000001');
    await fs.rename(chunk, `${chunk}.away`);

    disk.openDelay = 50;
    expect((await complete(uploadId, parts))._status).toBe(500);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await filesOutsideParts()).toEqual([]);

    disarm();
    await fs.rename(`${chunk}.away`, chunk);
    expect((await complete(uploadId, parts))._status).toBe(200);
    expect(await holds(key, WHOLE)).toBe(true);
  });

  it('a finished upload takes no more chunks and leaves none behind: a chunk whose body ends after the completion', async () => {
    const { uploadId, resumeToken, key, parts } = await readyUpload();

    const late = await call(`PUT ${BASE}/upload/chunked/:uploadId/chunk/:chunkIndex`, {
      params: { uploadId, chunkIndex: '0' },
      headers: { 'x-resume-token': resumeToken },
      rawBody: async () => {
        expect((await complete(uploadId, parts))._status).toBe(200);
        return FIRST;
      },
    });

    expect(late._status).toBe(409);
    expect(late._json.error.code).toBe('RESOURCE_CONFLICT');
    expect(await fs.readdir(join(rootDir, '.parts'))).toEqual([]);
    expect(await holds(key, WHOLE)).toBe(true);
    expect((await store.getSession(uploadId))!.status).toBe('completed');
  });

  it('a finished upload leaves no chunks behind: the reap guard removes those the completion could not', async () => {
    const { uploadId, parts } = await readyUpload();
    const rm = vi.spyOn(fs, 'rm').mockRejectedValue(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
    expect((await complete(uploadId, parts))._status).toBe(200);
    rm.mockRestore();
    expect(await fs.readdir(join(rootDir, '.parts'))).toHaveLength(1);

    const row = (await store.getSession(uploadId))!;
    const warn = vi.fn();
    const guard = createUploadSessionReapGuard(() => adapter, { info: vi.fn(), warn } as any);
    expect(await guard('sys_upload_session', [row as any])).toEqual([row.id]);

    expect(await fs.readdir(join(rootDir, '.parts'))).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a completion that fails after another one finished the upload leaves it completed', async () => {
    const { uploadId, key, parts } = await readyUpload();
    const assemble = adapter.completeChunkedUpload.bind(adapter);
    vi.spyOn(adapter, 'completeChunkedUpload').mockImplementationOnce(async (id, held) => {
      // The other completion runs whole before this one reaches the backend.
      expect((await complete(uploadId, parts))._status).toBe(200);
      return assemble(id, held);
    });

    expect((await complete(uploadId, parts))._status).toBe(500);

    expect((await store.getSession(uploadId))!.status).toBe('completed');
    expect(await holds(key, WHOLE)).toBe(true);
  });

  it('a completion stands when its parts cannot be removed afterwards', async () => {
    const { uploadId, key, parts } = await readyUpload();
    const rm = vi.spyOn(fs, 'rm').mockRejectedValue(Object.assign(new Error('EACCES'), { code: 'EACCES' }));

    const done = await complete(uploadId, parts);
    rm.mockRestore();

    expect(done._status, JSON.stringify(done._json)).toBe(200);
    expect(await holds(key, WHOLE)).toBe(true);
  });

  it('a chunk sent again that breaks off leaves the chunk the upload holds', async () => {
    const { uploadId, resumeToken, key, parts } = await readyUpload();

    disk.cutWriteFile = true;
    expect((await putChunk(uploadId, resumeToken, 0, FIRST))._status).toBe(500);
    disarm();

    const done = await complete(uploadId, parts);
    expect(done._status, JSON.stringify(done._json)).toBe(200);
    expect(await holds(key, WHOLE)).toBe(true);
  });

  it('an upload that breaks off leaves the file that stood under the key', async () => {
    await adapter.upload('docs/a.txt', Buffer.from('the first text'));

    disk.cutWriteFile = true;
    await expect(adapter.upload('docs/a.txt', Buffer.from('the second text'))).rejects.toMatchObject({ code: 'ENOSPC' });
    await expect(adapter.upload('docs/b.txt', Buffer.from('new'))).rejects.toMatchObject({ code: 'ENOSPC' });
    disarm();

    expect((await adapter.download('docs/a.txt')).toString()).toBe('the first text');
    expect(await filesOutsideParts()).toEqual(['docs/a.txt']);
  });

  it('a file still being written is not a stored object', async () => {
    const rename = fs.rename;
    let listed: string[] | undefined;
    let onDisk = 0;
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      onDisk = (await filesOutsideParts()).length;
      listed = (await adapter.list('')).items.map((i) => i.key);
      await rename(from, to);
    });

    await adapter.upload('docs/a.txt', Buffer.from('text'));

    expect(onDisk).toBe(1);
    expect(listed).toEqual([]);
    expect((await adapter.list('')).items.map((i) => i.key)).toEqual(['docs/a.txt']);
  });
});
