// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46319 — `GET /files/:fileId/watermarked` over a stand-in marker:
 * who is refused before a file is read, that a refusal never answers the
 * original, what the copy is called and what it says it leaves out, and an
 * Office file marked through its PDF copy. Who may read the file, and that the
 * organization offers the copy, are pinned over the real gate in
 * `file-download-permission.integration.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { envelopeViolations } from '@objectstack/spec/api';
import type { RouteHandler, WatermarkedCopyAnswer } from '@objectstack/spec/contracts';
import { LocalStorageAdapter } from './local-storage-adapter.js';
import { StorageMetadataStore, type FileRecord } from './metadata-store.js';
import { registerStorageFamily, type StorageRoutesOptions } from './storage-routes.js';
import { startFakeConverter, FAKE_PDF, type FakeConverter } from './preview-converter.testkit.js';
import { sheetXml, workbook } from './preview-xlsx-cut.testkit.js';
import { markedFormOf, refusalOfPreview, watermarkedCopyName, watermarkedCopyRefusal, type MakeWatermarkedCopy } from './watermarked-copy.js';
import { watermarkedCopyWords } from './watermarked-copy-words.js';
import { PREVIEW_CONVERTER_URL_ENV } from './preview-converter.js';

const ROUTE = '/api/v1/storage/files/:fileId/watermarked';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ORIGINAL = Buffer.from('%PDF-1.7 the original');
const MARKED = Buffer.from('%PDF-1.7 marked for wang');

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const done of cleanups.splice(0)) await done();
});

async function door(
  opts: {
    make?: MakeWatermarkedCopy | null;
    converter?: FakeConverter;
    maxPages?: number;
    routes?: Partial<StorageRoutesOptions>;
  } = {},
) {
  const rootDir = await fs.mkdtemp(join(tmpdir(), 'os-watermarked-'));
  cleanups.push(() => fs.rm(rootDir, { recursive: true, force: true }));
  const storage = new LocalStorageAdapter({ rootDir, signingSecret: 'test-secret' });
  const store = new StorageMetadataStore(null);
  const make = vi.fn<MakeWatermarkedCopy>(
    opts.make ??
      (async ({ read }) => {
        await read();
        return { ok: true, bytes: MARKED, contentType: 'application/pdf', pageCount: 3 };
      }),
  );
  const recorded = vi.fn(async () => undefined);
  const routes = new Map<string, RouteHandler>();
  const on = (path: string, handler: RouteHandler) => { routes.set(path, handler); };
  registerStorageFamily(
    { get: on, post: () => {}, put: () => {}, delete: () => {}, patch: () => {}, use: () => {} } as never,
    storage,
    store,
    {
      basePath: '/api/v1/storage',
      logger: { info: () => {}, warn: () => {} },
      resolveSession: async (req) => (req.headers?.['x-user'] ? { userId: String(req.headers['x-user']) } : null),
      ...(opts.converter ? { preview: { converterUrl: opts.converter.url, maxPages: opts.maxPages } } : {}),
      ...opts.routes,
    },
    undefined, undefined, undefined, undefined,
    recorded,
    async () => (opts.make === null ? undefined : make),
  );
  const seed = async (over: Partial<FileRecord> = {}, bytes: Buffer = ORIGINAL): Promise<FileRecord> => {
    const file: FileRecord = {
      id: 'f1', key: 'user/f1', name: '采购合同.pdf', mime_type: 'application/pdf', size: bytes.length, status: 'committed', ...over,
    };
    await storage.upload(file.key, bytes);
    return store.createFile(file);
  };
  const take = async (headers: Record<string, string> = { 'x-user': 'wang' }, query: Record<string, unknown> = {}) => {
    const out = { status: 200, body: undefined as any, sent: undefined as Buffer | undefined, headers: {} as Record<string, string> };
    const res: any = {
      json(data: unknown) { out.body = data; return res; },
      send(data: Buffer) { out.sent = data; return res; },
      status(code: number) { out.status = code; return res; },
      header(name: string, value: string) { out.headers[name.toLowerCase()] = value; return res; },
    };
    await routes.get(ROUTE)!({ params: { fileId: 'f1' }, query, headers, method: 'GET', path: ROUTE } as never, res);
    return out;
  };
  /** Ask until the PDF copy of an Office file is there. */
  const settle = async () => {
    for (let asked = 0; asked < 500; asked += 1) {
      const answer = await take();
      if (answer.status !== 202) return answer;
      expect(answer.body.data).toEqual({ status: 'generating', retryAfterSeconds: expect.any(Number), giveUpAfterSeconds: expect.any(Number) });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('never settled');
  };
  return { seed, take, settle, make, recorded, storage };
}

describe('the watermarked copy', () => {
  it('answers the marked bytes, to be saved and kept nowhere, and records the download', async () => {
    const d = await door();
    await d.seed();
    const answer = await d.take({ 'x-user': 'wang', 'accept-language': 'zh-CN' });
    expect(answer.status).toBe(200);
    expect(answer.sent).toEqual(MARKED);
    expect(answer.headers).toMatchObject({
      'content-type': 'application/pdf',
      'cache-control': 'private, no-store',
      'content-length': String(MARKED.length),
      'x-content-type-options': 'nosniff',
    });
    expect(answer.headers['content-disposition']).toMatch(/^attachment/);
    expect(decodeURIComponent(answer.headers['content-disposition']!)).toContain('采购合同-水印版.pdf');
    expect(answer.headers).not.toHaveProperty('x-objectstack-incomplete-copy');
    expect(d.make).toHaveBeenCalledWith({ sizeBytes: ORIGINAL.length, read: expect.any(Function) });
    expect(d.recorded).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'f1' }), { door: 'watermarked', rendition: 'watermarked' });
  });

  it('asks for a signed-in session first: nobody, an API key, and a kernel that reads no session are refused', async () => {
    const d = await door();
    // No file is there: the session is asked for before it is looked up.
    for (const headers of [{}, { 'x-api-key': 'osk_1' }, { 'x-user': 'wang', 'x-api-key': 'osk_1' }] as Array<Record<string, string>>) {
      expect((await d.take(headers)).body.error.code).toBe('AUTH_REQUIRED');
    }
    const open = await door({ routes: { resolveSession: undefined } });
    await open.seed();
    expect((await open.take()).status).toBe(401);
    const broken = await door({ routes: { resolveSession: async () => { throw new Error('down'); } } });
    expect((await broken.take()).status).toBe(401);
    expect(d.make).not.toHaveBeenCalled();
  });

  it('refuses a query parameter, a missing file, and a file nobody marks', async () => {
    const d = await door({ make: null });
    expect((await d.take(undefined, { purpose: 'download' })).status).toBe(400);
    expect((await d.take()).body.error.code).toBe('FILE_NOT_FOUND');
    await d.seed();
    expect((await d.take()).body.error.code).toBe('WATERMARKED_COPY_NOT_OFFERED');
  });

  it.each<[string, WatermarkedCopyAnswer, number, string, string | undefined, RegExp]>([
    ['a type', { ok: false, reason: 'type_unsupported' }, 415, 'WATERMARKED_COPY_TYPE_UNSUPPORTED', undefined, /没有水印版/],
    ['a size', { ok: false, reason: 'too_large', limitBytes: 10 * 1024 * 1024 }, 413, 'WATERMARKED_COPY_TOO_LARGE', undefined, /超过 10 MB/],
    ['a password', { ok: false, reason: 'password_protected' }, 422, 'WATERMARKED_COPY_PASSWORD_PROTECTED', undefined, /密码/],
    ['damage', { ok: false, reason: 'failed' }, 422, 'WATERMARKED_COPY_FAILED', undefined, /损坏/],
    ['a full queue', { ok: false, reason: 'busy' }, 503, 'WATERMARKED_COPY_BUSY', '5', /稍后重试/],
    ['a person in a hurry', { ok: false, reason: 'too_many_requests', retryAfterSeconds: 41.2 }, 429, 'RATE_LIMIT_EXCEEDED', '42', /太频繁/],
    ['a used-up month', { ok: false, reason: 'limit_reached' }, 403, 'WATERMARKED_COPY_LIMIT_REACHED', undefined, /下月 1 日恢复。你仍然可以在线查看/],
  ])('refuses %s with the reason, and never answers the original', async (_name, refusal, status, code, retryAfter, says) => {
    const d = await door({ make: async () => refusal });
    await d.seed();
    const answer = await d.take({ 'x-user': 'wang', 'accept-language': 'zh-CN' });
    expect(answer.status).toBe(status);
    expect(answer.body.error.code).toBe(code);
    expect(answer.body.error.userMessage).toMatch(says);
    expect(envelopeViolations(answer.body)).toEqual([]);
    expect(answer.headers['retry-after']).toBe(retryAfter);
    expect(answer.sent).toBeUndefined();
    expect(d.recorded).not.toHaveBeenCalled();
  });

  it('answers a marker that throws as a server fault, without the original', async () => {
    const d = await door({ make: async () => { throw new Error('the marker died'); } });
    await d.seed();
    const answer = await d.take();
    expect(answer.status).toBe(500);
    expect(answer.sent).toBeUndefined();
  });

  it('refuses a type nothing marks before asking the marker', async () => {
    const saved = process.env[PREVIEW_CONVERTER_URL_ENV];
    delete process.env[PREVIEW_CONVERTER_URL_ENV];
    cleanups.push(async () => { if (saved !== undefined) process.env[PREVIEW_CONVERTER_URL_ENV] = saved; });
    const d = await door();
    await d.seed({ name: 'a.zip', mime_type: 'application/zip' });
    expect((await d.take()).body.error.code).toBe('WATERMARKED_COPY_TYPE_UNSUPPORTED');
    // An Office file where nothing converts one.
    const office = await door();
    await office.seed({ name: 'a.docx', mime_type: DOCX });
    expect((await office.take()).body.error.code).toBe('WATERMARKED_COPY_TYPE_UNSUPPORTED');
    expect(d.make).not.toHaveBeenCalled();
    expect(office.make).not.toHaveBeenCalled();
  });
});

describe('the watermarked copy of an Office file', () => {
  const converterWith = async () => {
    const converter = await startFakeConverter();
    cleanups.push(() => converter.close());
    return converter;
  };

  it('marks the PDF copy the preview shows, once it is made', async () => {
    let read: Uint8Array | undefined;
    const d = await door({
      converter: await converterWith(),
      make: async (source) => {
        expect(source).not.toHaveProperty('sizeBytes');
        read = await source.read();
        return { ok: true, bytes: MARKED, contentType: 'application/pdf', pageCount: 3 };
      },
    });
    await d.seed({ name: 'Plan.docx', mime_type: DOCX }, Buffer.from('PK\u0003\u0004 a pretend office document'));
    const answer = await d.settle();
    expect(answer.sent).toEqual(MARKED);
    expect(Buffer.from(read!).toString()).toBe(String(FAKE_PDF));
    expect(answer.headers['content-disposition']).toContain('Plan (watermarked).pdf');
    expect(d.make).toHaveBeenCalledTimes(1); // not while it was being made
  });

  it('says what the copy leaves out: pages at the converter\'s cap, and rows of a cut workbook', async () => {
    const d = await door({ converter: await converterWith(), maxPages: 3 });
    await d.seed({ name: 'Plan.docx', mime_type: DOCX }, Buffer.from('PK\u0003\u0004 a pretend office document'));
    const answer = await d.settle();
    expect(answer.headers['x-objectstack-incomplete-copy']).toBe('pages=3');
    expect(answer.headers['content-disposition']).toContain('Plan (watermarked, incomplete).pdf');

    const sheets = await door({ converter: await converterWith() });
    await sheets.seed({ name: 'Rows.xlsx', mime_type: XLSX }, workbook([sheetXml(30_000)]));
    expect((await sheets.settle()).headers['x-objectstack-incomplete-copy']).toBe('sheet-rows=1000');
  });
});

describe('the parts of the door', () => {
  it('takes a file by its recorded type, and by its extension only where none is recorded', () => {
    const form = (name: string, mime_type: string) => markedFormOf({ id: 'f', key: 'k', name, mime_type, size: 1, status: 'committed' } as FileRecord);
    expect(form('a.pdf', 'application/pdf')).toBe('itself');
    expect(form('a', 'image/jpeg; charset=x')).toBe('itself');
    expect(form('a.PNG', 'application/octet-stream')).toBe('itself');
    expect(form('a.docx', DOCX)).toBe('preview');
    expect(form('a.pdf', 'text/html')).toBe('none');
    expect(form('a.gif', 'image/gif')).toBe('none');
    expect(form('a.txt', 'text/plain')).toBe('none');
  });

  it('names the copy after the file, by the type it is', () => {
    const name = (original: string, type: Parameters<typeof watermarkedCopyName>[1], incomplete = false) =>
      watermarkedCopyName(original, type, { locale: 'en', incomplete });
    expect(name('Contract.v2.docx', 'application/pdf')).toBe('Contract.v2 (watermarked).pdf');
    expect(name('scan.JPEG', 'image/jpeg')).toBe('scan (watermarked).JPEG');
    expect(name('scan', 'image/png')).toBe('scan (watermarked).png');
    expect(name('', 'application/pdf')).toBe('file (watermarked).pdf');
  });

  it('never sends a reader to the original, whose download they may not have', () => {
    expect(refusalOfPreview('PREVIEW_LIMIT_REACHED')).toMatchObject({ status: 403, code: 'PREVIEW_LIMIT_REACHED' });
    expect(refusalOfPreview('PREVIEW_LIMIT_REACHED').userMessage('zh-CN')).toContain('在线预览次数已用完');
    expect(refusalOfPreview('PREVIEW_CONVERTER_BUSY')).toMatchObject({ code: 'WATERMARKED_COPY_BUSY', retryAfterSeconds: 5 });
    expect(refusalOfPreview('PREVIEW_CONVERTER_TIMEOUT').code).toBe('WATERMARKED_COPY_FAILED');
    // An unknown language is answered in English.
    expect(watermarkedCopyRefusal('failed').userMessage('xx')).toBe(watermarkedCopyWords('en').refusal('failed'));
  });
});
