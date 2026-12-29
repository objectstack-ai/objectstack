// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Office preview doors (`GET /files/:fileId/preview/url` and
 * `GET /files/:fileId/preview`) against a real fake converter on a loopback
 * port: the download gate answers first and unchanged, no converter means no
 * byte read, no request waits for a conversion, a conversion is stored once and
 * shared, and each failure answers its own code — the permanent ones from the
 * record on the next request.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { envelopeViolations } from '@objectstack/spec/api';
import type { IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import { LocalStorageAdapter } from './local-storage-adapter.js';
import { StorageMetadataStore, type FileRecord } from './metadata-store.js';
import { registerStorageRoutes, type StorageRoutesOptions } from './storage-routes.js';
import {
  ABANDON_MARGIN_MS,
  createPreviewDoor,
  MAX_CONVERSIONS_IN_FLIGHT,
  MAX_CONVERSIONS_WAITING,
  OUTCOME_REMEMBERED_MS,
  previewDerivedKey,
  readPreviewState,
  type PreviewDoor,
} from './preview-door.js';
import {
  PREVIEW_CONVERTER_URL_ENV,
  PREVIEWABLE_EXTENSIONS,
  previewableTypeOf,
  previewRecipe,
  resolvePreviewConverter,
  looksLikeOfficeFile,
  type ResolvedPreviewConverter,
  type PreviewFetch,
} from './preview-converter.js';
import { FAKE_PDF, startFakeConverter, type FakeConverter } from './preview-converter.testkit.js';
import { sheetXml, workbook } from './preview-xlsx-cut.testkit.js';

const BASE = '/api/v1/storage';
const URL_ROUTE = `${BASE}/files/:fileId/preview/url`;
const REDIRECT_ROUTE = `${BASE}/files/:fileId/preview`;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface Captured {
  status: number;
  body: any;
  headers: Record<string, string>;
}

function mount(storage: any, store: StorageMetadataStore, routeOpts: Partial<StorageRoutesOptions> = {}) {
  const routes = new Map<string, RouteHandler>();
  const http = {
    get: (p: string, h: RouteHandler) => { routes.set(`GET:${p}`, h); },
    post: (p: string, h: RouteHandler) => { routes.set(`POST:${p}`, h); },
    put: (p: string, h: RouteHandler) => { routes.set(`PUT:${p}`, h); },
    delete: () => {},
    patch: () => {},
    use: () => {},
    listen: async () => {},
    close: async () => {},
  };
  registerStorageRoutes(http as any, storage, store, {
    basePath: BASE,
    logger: { info: () => {}, warn: () => {} },
    ...routeOpts,
  });
  return routes;
}

async function drive(
  routes: Map<string, RouteHandler>,
  path: string,
  req: Partial<IHttpRequest> = {},
): Promise<Captured> {
  const handler = routes.get(`GET:${path}`);
  if (!handler) throw new Error(`no handler for GET ${path}`);
  const captured: Captured = { status: 200, body: undefined, headers: {} };
  const res: any = {
    json(data: any) { captured.body = data; },
    send() {},
    status(code: number) { captured.status = code; return res; },
    header(name: string, value: string) { captured.headers[name.toLowerCase()] = value; return res; },
  };
  await handler(
    { params: {}, query: {}, body: undefined, headers: {}, method: 'GET', path, ...req } as IHttpRequest,
    res as IHttpResponse,
  );
  return captured;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ask as a client does until the door stops saying the copy is being made: its last answer. */
async function settle(routes: Map<string, RouteHandler>, path: string, req: Partial<IHttpRequest> = {}): Promise<Captured> {
  for (let asked = 0; asked < 500; asked += 1) {
    const answer = await drive(routes, path, req);
    if (answer.status !== 202 && answer.body?.error?.code !== 'PREVIEW_GENERATING') return answer;
    await wait(5);
  }
  throw new Error('the preview never settled');
}

/** The same, on the door itself. */
async function settleDoor(door: PreviewDoor, read: () => Promise<FileRecord>) {
  for (let asked = 0; asked < 500; asked += 1) {
    const answer = await door.prepare(await read());
    if (!answer.ok || answer.status === 'ready') return answer;
    await wait(5);
  }
  throw new Error('the preview never settled');
}

/** Move the clock past the window in which a finished conversion's outcome is answered from memory. */
function pastTheRememberedWindow(ms = OUTCOME_REMEMBERED_MS + 1): void {
  const now = Date.now() + ms;
  vi.useFakeTimers({ toFake: ['Date'], now });
}
afterEach(() => { vi.useRealTimers(); });

async function tmpAdapter(): Promise<LocalStorageAdapter> {
  const rootDir = join(tmpdir(), `os-preview-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(rootDir, { recursive: true });
  return new LocalStorageAdapter({ rootDir, signingSecret: 'test-secret' });
}

let seq = 0;
/** A committed file with bytes in the adapter. */
async function seedFile(
  adapter: LocalStorageAdapter,
  store: StorageMetadataStore,
  over: Partial<FileRecord> = {},
): Promise<FileRecord> {
  seq += 1;
  const id = over.id ?? `f-preview-${seq}`;
  const bytes = Buffer.from('PK\u0003\u0004 a pretend office document');
  const rec: FileRecord = {
    id,
    key: `user/${id}.docx`,
    name: 'Quarterly Report (confidential).docx',
    mime_type: DOCX,
    size: bytes.length,
    status: 'committed',
    ...over,
  };
  await adapter.upload(rec.key, bytes);
  return store.createFile(rec);
}

const RECORDED_FAILURES: Array<{ name: string; answer: FakeConverter['answer']; status: number; code: string }> = [
  {
    name: 'a password-protected document (the converter\'s 400)',
    answer: { kind: 'status', status: 400, body: 'LibreOffice failed to process a document: a password may be required, or, if one has been given, it is invalid.' },
    status: 422,
    code: 'PREVIEW_PASSWORD_PROTECTED',
  },
  { name: 'a converter that answers non-PDF bytes', answer: { kind: 'pdf', body: '<html>not a pdf</html>' }, status: 422, code: 'PREVIEW_CONVERSION_FAILED' },
  { name: 'a converter 500 (the document crashed the conversion)', answer: { kind: 'status', status: 500 }, status: 422, code: 'PREVIEW_CONVERSION_FAILED' },
  { name: 'a 400 that is not about a password', answer: { kind: 'status', status: 400, body: 'Invalid form data' }, status: 422, code: 'PREVIEW_CONVERSION_FAILED' },
];

describe('the preview doors with no converter configured', () => {
  const saved = process.env[PREVIEW_CONVERTER_URL_ENV];
  beforeEach(() => { delete process.env[PREVIEW_CONVERTER_URL_ENV]; });
  afterEach(() => { if (saved !== undefined) process.env[PREVIEW_CONVERTER_URL_ENV] = saved; });

  for (const route of [URL_ROUTE, REDIRECT_ROUTE]) {
    it(`${route} answers 404 PREVIEW_NOT_CONFIGURED and reads no byte`, async () => {
      const adapter = await tmpAdapter();
      const store = new StorageMetadataStore(null);
      const file = await seedFile(adapter, store);
      const download = vi.spyOn(adapter, 'download');
      const upload = vi.spyOn(adapter, 'upload');
      const routes = mount(adapter, store);

      const answer = await drive(routes, route, { params: { fileId: file.id }, headers: { 'accept-language': 'zh-CN' } });
      expect(answer.status).toBe(404);
      expect(answer.body.error.code).toBe('PREVIEW_NOT_CONFIGURED');
      expect(answer.body.error.userMessage).toBe('此文件暂不支持在线预览，请下载后查看。');
      expect(envelopeViolations(answer.body)).toEqual([]);
      expect(download).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
      expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
    });
  }

  it('a misconfigured converter is said once at registration and answered as not configured', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const warn = vi.fn();
    const routes = mount(adapter, store, {
      preview: { converterUrl: 'http://admin:hunter2@gotenberg.internal:3000' },
      logger: { info: () => {}, warn },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('hunter2');
    const answer = await drive(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.body.error.code).toBe('PREVIEW_NOT_CONFIGURED');
    expect(answer.body.error.userMessage).toBe('Online preview is not available for this file. Download it to open it.');
  });
});

describe('the preview doors answer the download gate first, unchanged', () => {
  let fake: FakeConverter;
  beforeEach(async () => { fake = await startFakeConverter(); });
  afterEach(async () => { await fake.close(); });

  it('a caller the download refuses gets the download\'s status, code and message from both preview doors', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const attached = await seedFile(adapter, store, { scope: 'attachments' });
    const fieldOwned = await seedFile(adapter, store, { ref_object: 'account', ref_id: 'a1', ref_field: 'contract' });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url }, authorizeFileRead: async () => 'deny' });

    for (const file of [attached, fieldOwned]) {
      const download = await drive(routes, `${BASE}/files/:fileId/url`, { params: { fileId: file.id } });
      expect(download.status).toBe(403);
      for (const route of [URL_ROUTE, REDIRECT_ROUTE]) {
        const preview = await drive(routes, route, { params: { fileId: file.id } });
        expect(preview.status).toBe(download.status);
        expect(preview.body).toEqual(download.body);
      }
    }
    expect(fake.requests).toEqual([]);
  });

  // ADR-0138 D2: the `public_read` download is an anonymous door class; the
  // preview is not one, so an unauthenticated request is answered 401 before
  // the query, the file, its type or size, or the converter is looked at.
  it('an anonymous caller is answered 401 AUTH_REQUIRED by both preview doors before anything is read', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const unclaimed = await seedFile(adapter, store);
    const publicRead = await seedFile(adapter, store, { acl: 'public_read' });
    const offList = await seedFile(adapter, store, { mime_type: 'text/html', name: 'page.html' });
    const authorizeFileRead = vi.fn(async () => 'allow' as const);
    const getFile = vi.spyOn(store, 'getFile');
    const download = vi.spyOn(adapter, 'download');
    const routes = mount(adapter, store, {
      preview: { converterUrl: fake.url },
      resolveSession: async () => null,
      authorizeFileRead,
    });

    for (const route of [URL_ROUTE, REDIRECT_ROUTE]) {
      for (const fileId of [unclaimed.id, publicRead.id, offList.id, 'no-such-file']) {
        for (const query of [{}, { format: 'pdf' }]) {
          const answer = await drive(routes, route, { params: { fileId }, query: query as any });
          expect(answer.status, `${route} ${fileId}`).toBe(401);
          expect(answer.body.error.code).toBe('AUTH_REQUIRED');
          expect(envelopeViolations(answer.body)).toEqual([]);
          expect(answer.headers.location).toBeUndefined();
        }
      }
    }
    expect(getFile).not.toHaveBeenCalled();
    expect(authorizeFileRead).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(fake.requests).toEqual([]);

    // Control: the same public_read file and unknown id still get the download's door answers.
    const publicDownload = await drive(routes, `${BASE}/files/:fileId`, { params: { fileId: publicRead.id } });
    expect(publicDownload.status).toBe(302);
    const unknownDownload = await drive(routes, `${BASE}/files/:fileId`, { params: { fileId: 'no-such-file' } });
    expect(unknownDownload.status).toBe(404);
  });

  it('a signed-in caller passes the 401 gate and gets the download\'s answers for an unknown file', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const routes = mount(adapter, store, {
      preview: { converterUrl: fake.url },
      resolveSession: async () => ({ userId: 'u1' }),
    });
    const download = await drive(routes, `${BASE}/files/:fileId`, { params: { fileId: 'no-such-file' } });
    const preview = await drive(routes, REDIRECT_ROUTE, { params: { fileId: 'no-such-file' } });
    expect(download.status).toBe(404);
    expect(preview.status).toBe(404);
    expect(preview.body).toEqual(download.body);
    expect(fake.requests).toEqual([]);
  });

  it('a request carrying only an API key is judged by the authorizer, public_read included', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const publicRead = await seedFile(adapter, store, { acl: 'public_read', ref_object: 'account', ref_id: 'a1', ref_field: 'logo' });
    const authorizeFileRead = vi.fn(async () => 'unauthenticated' as const);
    const routes = mount(adapter, store, {
      preview: { converterUrl: fake.url },
      resolveSession: async () => null,
      authorizeFileRead,
    });
    const answer = await drive(routes, URL_ROUTE, {
      params: { fileId: publicRead.id },
      headers: { 'x-api-key': 'osk_not_a_real_key' },
    });
    expect(authorizeFileRead).toHaveBeenCalledTimes(1);
    expect(answer.status).toBe(401);
    expect(answer.body.error.code).toBe('AUTH_REQUIRED');
    expect(fake.requests).toEqual([]);
  });

  it('[#46121] a file the caller may only view is shown to a session, inline, and refused to an API key', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const doc = await seedFile(adapter, store, { ref_object: 'account', ref_id: 'a1', ref_field: 'doc' });
    const pdf = await seedFile(adapter, store, {
      name: 'a.pdf', mime_type: 'application/pdf', ref_object: 'account', ref_id: 'a1', ref_field: 'pdf',
    });
    const view = { preview: { converterUrl: fake.url }, authorizeFileRead: async () => 'view' as const };
    const signedIn = mount(adapter, store, { ...view, resolveSession: async () => ({ userId: 'u1' }) });
    // The Office copy, as for everyone; the PDF is the file itself, with no conversion.
    expect((await settle(signedIn, URL_ROUTE, { params: { fileId: doc.id } })).body.data).toMatchObject({ status: 'ready' });
    const converted = fake.requests.length;
    expect((await drive(signedIn, URL_ROUTE, { params: { fileId: pdf.id } })).body.data).toMatchObject({ status: 'ready' });
    expect((await drive(signedIn, REDIRECT_ROUTE, { params: { fileId: pdf.id } })).status).toBe(302);
    expect(fake.requests.length).toBe(converted);
    // A CSV and an SVG are drawn by the Console from the bytes: a link from the JSON door, never a redirect that saves them.
    for (const drawn of [
      { name: 'a.csv', mime_type: 'application/vnd.ms-excel' },
      { name: 'a.svg', mime_type: 'image/svg+xml' },
    ]) {
      const { id } = await seedFile(adapter, store, { ...drawn, ref_object: 'account', ref_id: 'a1', ref_field: 'f' });
      const before = fake.requests.length;
      expect((await drive(signedIn, URL_ROUTE, { params: { fileId: id } })).body.data).toMatchObject({ status: 'ready' });
      expect(fake.requests.length).toBe(before);
      expect((await drive(signedIn, REDIRECT_ROUTE, { params: { fileId: id } })).status).not.toBe(302);
    }

    const keyed = mount(adapter, store, { ...view, resolveSession: async () => null });
    for (const fileId of [doc.id, pdf.id]) {
      const refused = await drive(keyed, URL_ROUTE, { params: { fileId }, headers: { 'x-api-key': 'osk_not_a_real_key' } });
      expect([refused.status, refused.body.error.code]).toEqual([403, 'FILE_DOWNLOAD_NOT_PERMITTED']);
    }
  });

  it('a query parameter is refused 400 before anything is read', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const getFile = vi.spyOn(store, 'getFile');
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answer = await drive(routes, URL_ROUTE, { params: { fileId: file.id }, query: { format: 'pdf' } as any });
    expect(answer.status).toBe(400);
    expect(answer.body.error.code).toBe('VALIDATION_ERROR');
    expect(getFile).not.toHaveBeenCalled();
  });
});

describe('the preview doors with a converter', () => {
  let fake: FakeConverter;
  beforeEach(async () => { fake = await startFakeConverter(); });
  afterEach(async () => { await fake.close(); });

  it('the first request converts and stores; the second reads the stored PDF and sends nothing', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const routes = mount(adapter, store, {
      preview: { converterUrl: fake.url, converterUsername: 'os', converterPassword: 's3cret' },
    });

    const first = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(first.status).toBe(200);
    expect(envelopeViolations(first.body)).toEqual([]);
    expect(typeof first.body.data.url).toBe('string');
    expect(fake.conversions()).toHaveLength(1);

    const sent = fake.conversions()[0];
    expect(sent.authorization).toBe(`Basic ${Buffer.from('os:s3cret').toString('base64')}`);
    expect(sent.body).toContain('filename="source.docx"');
    expect(sent.body).not.toContain('Quarterly Report');
    expect(sent.body).not.toContain('singlePage');
    expect(sent.body).toMatch(/name="nativePages"\r\n\r\n1-50/);

    expect((await adapter.download(previewDerivedKey(file.id))).toString('latin1')).toBe(FAKE_PDF);
    const state = readPreviewState((await store.getFile(file.id))?.preview_state);
    expect(state).toMatchObject({ status: 'ready', converterVersion: '8.0.0' });

    const second = await settle(routes, REDIRECT_ROUTE, { params: { fileId: file.id } });
    expect(second.status).toBe(302);
    expect(second.headers.location).toBeTruthy();
    expect(fake.conversions()).toHaveLength(1);
  });

  it('the link is the derived PDF, named after the source plus .pdf, served inline as application/pdf', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const signed = vi.spyOn(adapter, 'getPresignedDownload');
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(signed).toHaveBeenCalledWith(previewDerivedKey(file.id), expect.any(Number), {
      filename: 'Quarterly Report (confidential).docx.pdf',
      contentType: 'application/pdf',
    });
  });

  it('a spreadsheet is sent with singlePage=true, and the page cap rides every conversion', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store, { mime_type: XLSX, name: 'wide.xlsx' });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url, maxPages: 5 } });
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    expect(fake.conversions()[0].body).toContain('filename="source.xlsx"');
    expect(fake.conversions()[0].body).toMatch(/name="nativePages"\r\n\r\n1-5/);
    expect(fake.conversions()[0].body).toMatch(/name="singlePage"\r\n\r\ntrue/);
  });

  it('two simultaneous requests for one file reach the converter once', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.delayMs = 100;
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const [a, b] = await Promise.all([
      settle(routes, URL_ROUTE, { params: { fileId: file.id } }),
      settle(routes, REDIRECT_ROUTE, { params: { fileId: file.id } }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(302);
    expect(fake.conversions()).toHaveLength(1);
  });

  it('at most two conversions are in flight at once in a process', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const files = await Promise.all([1, 2, 3, 4].map(() => seedFile(adapter, store)));
    fake.delayMs = 80;
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answers = await Promise.all(files.map((f) => settle(routes, URL_ROUTE, { params: { fileId: f.id } })));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect(fake.conversions()).toHaveLength(4);
    expect(fake.peakInFlight).toBe(2);
  });

  it('a source over the cap is refused 413 from sys_file.size, before any byte is read', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store, { size: 2 * 1024 * 1024 });
    const download = vi.spyOn(adapter, 'download');
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url, maxSourceMb: 1 } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.status).toBe(413);
    expect(answer.body.error.code).toBe('PREVIEW_SOURCE_TOO_LARGE');
    expect(download).not.toHaveBeenCalled();
    expect(fake.requests).toEqual([]);
  });

  it('a type off the list is refused 415 and nothing is sent — html included', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const html = await seedFile(adapter, store, { mime_type: 'text/html', name: 'page.docx' });
    const pdf = await seedFile(adapter, store, { mime_type: 'application/pdf', name: 'x.pdf' });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    for (const file of [html, pdf]) {
      const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id }, headers: { 'accept-language': 'zh-CN,zh;q=0.9' } });
      expect(answer.status).toBe(415);
      expect(answer.body.error.code).toBe('PREVIEW_TYPE_UNSUPPORTED');
      expect(answer.body.error.userMessage).toBe('此类型的文件无法预览，请下载后查看。');
    }
    expect(fake.requests).toEqual([]);
  });

  it('a WPS spreadsheet and slide deck go to the converter under names it accepts (objectstack#42588)', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const et = await seedFile(adapter, store, { mime_type: 'application/octet-stream', name: '台账.et' });
    const dps = await seedFile(adapter, store, { mime_type: '', name: '汇报.dps' });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    for (const file of [et, dps]) expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    const [sheet, deck] = fake.conversions().map((c) => c.body);
    expect(sheet).toContain('filename="source.xls"');
    expect(sheet).toContain('name="singlePage"');
    expect(deck).toContain('filename="source.ppt"');
    expect(deck).not.toContain('name="singlePage"');
  });

  for (const c of RECORDED_FAILURES) {
    it(`${c.name} answers ${c.status} ${c.code}, is recorded, and is not retried`, async () => {
      const adapter = await tmpAdapter();
      const store = new StorageMetadataStore(null);
      const file = await seedFile(adapter, store);
      fake.answer = c.answer;
      const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });

      const first = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
      expect(first.status).toBe(c.status);
      expect(first.body.error.code).toBe(c.code);
      expect(envelopeViolations(first.body)).toEqual([]);
      expect(readPreviewState((await store.getFile(file.id))?.preview_state)).toMatchObject({ status: 'failed', reason: c.code });
      expect(await adapter.exists(previewDerivedKey(file.id))).toBe(false);

      fake.answer = { kind: 'pdf' };
      pastTheRememberedWindow();
      const again = await settle(routes, REDIRECT_ROUTE, { params: { fileId: file.id } });
      expect(again.status).toBe(c.status);
      expect(again.body.error.code).toBe(c.code);
      expect(fake.conversions()).toHaveLength(1);
    });
  }

  it('a timeout answers 504 PREVIEW_CONVERTER_TIMEOUT; the first alone is not recorded, the second alone in a row is', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.answer = { kind: 'hang' };
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url, timeoutSeconds: 0.2 } });
    const first = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(first.status).toBe(504);
    expect(first.body.error.code).toBe('PREVIEW_CONVERTER_TIMEOUT');
    expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
    pastTheRememberedWindow();
    const second = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(second.status).toBe(504);
    expect(readPreviewState((await store.getFile(file.id))?.preview_state)).toMatchObject({
      status: 'failed',
      reason: 'PREVIEW_CONVERTER_TIMEOUT',
    });
    fake.answer = { kind: 'pdf' };
    pastTheRememberedWindow();
    const again = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(again.body.error.code).toBe('PREVIEW_CONVERTER_TIMEOUT');
    expect(fake.conversions()).toHaveLength(2);
  });

  it('files that time out together, beside each other, are never recorded however often it happens', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const files = await Promise.all([1, 2].map(() => seedFile(adapter, store)));
    fake.answer = { kind: 'hang' };
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url, timeoutSeconds: 0.2 } });
    for (let round = 0; round < 3; round += 1) {
      const answers = await Promise.all(files.map((f) => settle(routes, URL_ROUTE, { params: { fileId: f.id } })));
      expect(answers.map((a) => a.body.error.code)).toEqual(['PREVIEW_CONVERTER_TIMEOUT', 'PREVIEW_CONVERTER_TIMEOUT']);
      pastTheRememberedWindow();
    }
    for (const f of files) expect((await store.getFile(f.id))?.preview_state ?? null).toBeNull();
    fake.answer = { kind: 'pdf' };
    const answers = await Promise.all(files.map((f) => settle(routes, URL_ROUTE, { params: { fileId: f.id } })));
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
  });

  it('a busy converter (503) answers PREVIEW_CONVERTER_BUSY and is NOT recorded: the next request tries again', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.answer = { kind: 'status', status: 503 };
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const first = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(first.status).toBe(503);
    expect(first.body.error.code).toBe('PREVIEW_CONVERTER_BUSY');
    expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
    fake.answer = { kind: 'pdf' };
    pastTheRememberedWindow();
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    expect(fake.conversions()).toHaveLength(2);
  });

  for (const status of [401, 404, 502, 504]) {
    it(`a converter (or proxy) answering ${status} — not about the document — answers PREVIEW_CONVERTER_UNREACHABLE, not recorded`, async () => {
      const adapter = await tmpAdapter();
      const store = new StorageMetadataStore(null);
      const file = await seedFile(adapter, store);
      fake.answer = { kind: 'status', status };
      const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
      const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
      expect(answer.status).toBe(502);
      expect(answer.body.error.code).toBe('PREVIEW_CONVERTER_UNREACHABLE');
      expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
      fake.answer = { kind: 'pdf' };
      pastTheRememberedWindow();
      expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    });
  }

  it('a 429 is busy like a 503, not recorded', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.answer = { kind: 'status', status: 429 };
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).body.error.code).toBe('PREVIEW_CONVERTER_BUSY');
    expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
  });

  for (const route of [URL_ROUTE, REDIRECT_ROUTE]) {
    it(`a 402 (the month's allowance is used up) answers 403 PREVIEW_LIMIT_REACHED on ${route}, not recorded`, async () => {
      const adapter = await tmpAdapter();
      const store = new StorageMetadataStore(null);
      const file = await seedFile(adapter, store);
      fake.answer = { kind: 'status', status: 402 };
      const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
      const answer = await settle(routes, route, { params: { fileId: file.id }, headers: { 'accept-language': 'zh-CN' } });
      expect(answer.status).toBe(403);
      expect(answer.body.error).toMatchObject({ code: 'PREVIEW_LIMIT_REACHED', userMessage: '本月的在线预览次数已用完，请下载查看。' });
      expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
      // The next month: the same file converts.
      fake.answer = { kind: 'pdf' };
      pastTheRememberedWindow();
      expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    });
  }

  it('an unreachable converter answers 502 PREVIEW_CONVERTER_UNREACHABLE, not recorded', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const deadUrl = fake.url;
    await fake.close();
    const routes = mount(adapter, store, { preview: { converterUrl: deadUrl } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.status).toBe(502);
    expect(answer.body.error.code).toBe('PREVIEW_CONVERTER_UNREACHABLE');
    expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
    fake = await startFakeConverter(); // for afterEach
  });

  it('a changed converter version allows one new attempt after a recorded failure', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.answer = { kind: 'status', status: 500 };
    expect((await settle(mount(adapter, store, { preview: { converterUrl: fake.url } }), URL_ROUTE, { params: { fileId: file.id } })).status).toBe(422);

    // A new mount reads the version afresh (the read is reused for minutes within one door).
    fake.version = '8.1.0';
    fake.answer = { kind: 'pdf' };
    // Its first request does not wait for that read, so the record still answers it; the next one converts.
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(422);
    await vi.waitFor(async () => {
      expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    });
    expect(fake.conversions()).toHaveLength(2);
    expect(readPreviewState((await store.getFile(file.id))?.preview_state)).toMatchObject({ status: 'ready', converterVersion: '8.1.0' });
  });

  it('a ready record whose PDF is gone is converted again', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    await adapter.delete(previewDerivedKey(file.id));
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    expect(fake.conversions()).toHaveLength(2);
  });
});

describe('no preview request waits for a conversion (objectstack#42570)', () => {
  let fake: FakeConverter;
  beforeEach(async () => { fake = await startFakeConverter(); });
  afterEach(async () => { await fake.close(); });

  const GENERATING = { status: 'generating', retryAfterSeconds: 2, giveUpAfterSeconds: 40 };
  const stateOf = async (store: StorageMetadataStore, id: string) => readPreviewState((await store.getFile(id))?.preview_state);
  const resolved = (over: Record<string, unknown> = {}): ResolvedPreviewConverter => {
    const r = resolvePreviewConverter({ converterUrl: fake.url, ...over }, {});
    if (r.state !== 'configured') throw new Error('expected a configured converter');
    return r.resolved;
  };
  const DOCX_TYPE = previewableTypeOf({ mime_type: DOCX })!;
  const stamp = (at: number, converterVersion = '8.0.0') =>
    JSON.stringify({ status: 'generating', converterVersion, recipe: 'any', at: new Date(at).toISOString() });

  it('the JSON door answers 202 generating while the converter works, then the link', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.answer = { kind: 'hang' };
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });

    // The converter never answers here, so an answer at all means the request did not wait.
    const first = await drive(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(first.status).toBe(202);
    expect(first.body).toEqual({ success: true, data: GENERATING });
    await vi.waitFor(async () => expect(await stateOf(store, file.id)).toMatchObject({ status: 'generating', converterVersion: '8.0.0' }));

    fake.answer = { kind: 'pdf' };
    const other = await seedFile(adapter, store);
    const ready = await settle(routes, URL_ROUTE, { params: { fileId: other.id } });
    expect(ready.status).toBe(200);
    expect(ready.body.data).toEqual({ status: 'ready', url: expect.any(String) });
  });

  it('the 302 door answers 409 PREVIEW_GENERATING with Retry-After, then redirects', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.delayMs = 50;
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const first = await drive(routes, REDIRECT_ROUTE, { params: { fileId: file.id }, headers: { 'accept-language': 'zh-CN' } });
    expect(first.status).toBe(409);
    expect(first.headers['retry-after']).toBe('2');
    expect(first.headers.location).toBeUndefined();
    expect(first.body.error).toMatchObject({ code: 'PREVIEW_GENERATING', userMessage: '正在生成预览，请过几秒再试。' });
    expect(envelopeViolations(first.body)).toEqual([]);
    expect((await settle(routes, REDIRECT_ROUTE, { params: { fileId: file.id } })).status).toBe(302);
  });

  it('a converter whose version never answers does not hold the request', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const door = createPreviewDoor({
      storage: adapter,
      store,
      converter: resolvePreviewConverter({ converterUrl: 'http://converter.test', timeoutSeconds: 0.2 }, {}),
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
    });
    expect(await door.prepare(file)).toMatchObject({ ok: true, status: 'generating' });
    // Run it out: a conversion left open would hold one of the process's two slots in the next test.
    expect(await settleDoor(door, async () => (await store.getFile(file.id))!)).toMatchObject({ ok: false });
  });

  it('ten simultaneous first requests for one file reach the converter once', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.delayMs = 30;
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answers = await Promise.all(Array.from({ length: 10 }, () => settle(routes, URL_ROUTE, { params: { fileId: file.id } })));
    expect(answers.map((a) => a.status)).toEqual(Array(10).fill(200));
    expect(fake.conversions()).toHaveLength(1);
  });

  it('with the converter down, ten polls inside the remembered window reach it once, and the row keeps no stamp', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    let sent = 0;
    const door = createPreviewDoor({
      storage: adapter,
      store,
      converter: resolvePreviewConverter({ converterUrl: 'http://converter.test' }, {}),
      fetchImpl: async (url) => {
        if (!url.endsWith('/version')) sent += 1;
        throw new TypeError('fetch failed');
      },
    });
    const read = async () => (await store.getFile(file.id))!;
    for (let poll = 0; poll < 10; poll += 1) {
      expect(await settleDoor(door, read)).toMatchObject({ ok: false, code: 'PREVIEW_CONVERTER_UNREACHABLE' });
    }
    expect(sent).toBe(1);
    expect((await read()).preview_state ?? null).toBeNull();
  });

  it('an unrecorded timeout is answered from memory by the next polls, not converted again', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.answer = { kind: 'hang' };
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url, timeoutSeconds: 0.1 } });
    for (let poll = 0; poll < 5; poll += 1) {
      expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).body.error.code).toBe('PREVIEW_CONVERTER_TIMEOUT');
    }
    expect(fake.conversions()).toHaveLength(1);
    expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();
  });

  it('a storage fault in the background answers 500 to the polls that follow, and is tried again later', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const upload = vi.spyOn(adapter, 'upload').mockRejectedValue(new Error('disk full'));
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    for (let poll = 0; poll < 3; poll += 1) {
      const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
      expect(answer.status).toBe(500);
      expect(answer.body.error.code).toBe('INTERNAL');
      expect(JSON.stringify(answer.body)).not.toContain('disk full');
    }
    expect(fake.conversions()).toHaveLength(1);
    expect((await store.getFile(file.id))?.preview_state ?? null).toBeNull();

    upload.mockRestore();
    pastTheRememberedWindow();
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
  });

  it('a copy whose ready record could not be written is still answered, without converting on every poll', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    vi.spyOn(store, 'updateFile').mockRejectedValue(new Error('database is locked'));
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    for (let poll = 0; poll < 3; poll += 1) {
      expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    }
    expect(fake.conversions()).toHaveLength(1);
  });

  it('a young generating stamp from another process starts nothing; an abandoned one is converted again', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const abandonAfter = 25_000 + ABANDON_MARGIN_MS;

    await store.updateFile(file.id, { preview_state: stamp(Date.now() - abandonAfter + 5_000) });
    for (let poll = 0; poll < 3; poll += 1) {
      expect((await drive(routes, URL_ROUTE, { params: { fileId: file.id } })).body.data).toEqual(GENERATING);
    }
    await wait(30);
    expect(fake.conversions()).toHaveLength(0);

    await store.updateFile(file.id, { preview_state: stamp(Date.now() - abandonAfter - 1_000) });
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    expect(fake.conversions()).toHaveLength(1);
  });

  it('a file waiting for a slot holds no bytes and carries no stamp until its conversion starts', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const files = await Promise.all([1, 2, 3].map(() => seedFile(adapter, store)));
    fake.delayMs = 150;
    const download = vi.spyOn(adapter, 'download');
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    for (const f of files) expect((await drive(routes, URL_ROUTE, { params: { fileId: f.id } })).status).toBe(202);
    await vi.waitFor(() => expect(fake.conversions()).toHaveLength(2));
    expect(await stateOf(store, files[2].id)).toBeNull();
    expect(download).toHaveBeenCalledTimes(2);
    expect((await drive(routes, URL_ROUTE, { params: { fileId: files[2].id } })).body.data).toEqual(GENERATING);

    await vi.waitFor(async () => expect(await stateOf(store, files[2].id)).toMatchObject({ status: 'generating' }));
    expect((await settle(routes, URL_ROUTE, { params: { fileId: files[2].id } })).status).toBe(200);
    expect(fake.peakInFlight).toBe(MAX_CONVERSIONS_IN_FLIGHT);
  });

  it('past the waiting bound a request is answered busy, and is taken once there is room', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    fake.delayMs = 60;
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const held = await Promise.all(Array.from({ length: MAX_CONVERSIONS_IN_FLIGHT + MAX_CONVERSIONS_WAITING }, () => seedFile(adapter, store)));
    const extra = await seedFile(adapter, store);
    for (const [i, f] of held.entries()) {
      expect((await drive(routes, URL_ROUTE, { params: { fileId: f.id } })).status).toBe(202);
      // The first two hold the slots before the waiting ones are counted.
      if (i === MAX_CONVERSIONS_IN_FLIGHT - 1) await vi.waitFor(() => expect(fake.conversions()).toHaveLength(MAX_CONVERSIONS_IN_FLIGHT));
    }
    const refused = await drive(routes, URL_ROUTE, { params: { fileId: extra.id } });
    expect(refused.status).toBe(503);
    expect(refused.body.error.code).toBe('PREVIEW_CONVERTER_BUSY');

    await Promise.all(held.map((f) => settle(routes, URL_ROUTE, { params: { fileId: f.id } })));
    expect((await settle(routes, URL_ROUTE, { params: { fileId: extra.id } })).status).toBe(200);
  });

  it('a changed page cap converts a ready file again, once; a row limit does so for an .xlsx only', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const docx = await seedFile(adapter, store);
    const xlsx = await seedFile(adapter, store, { mime_type: XLSX, name: 'a.xlsx' });
    const sentBy = async (preview: Record<string, unknown>, file: FileRecord) => {
      const before = fake.conversions().length;
      const routes = mount(adapter, store, { preview: { converterUrl: fake.url, ...preview } });
      expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
      return fake.conversions().length - before;
    };
    expect(await sentBy({}, docx)).toBe(1);
    expect(await sentBy({}, xlsx)).toBe(1);
    expect(await sentBy({}, docx)).toBe(0);
    expect(await sentBy({ maxPages: 5 }, docx)).toBe(1);
    expect(await sentBy({ maxPages: 5 }, docx)).toBe(0);
    expect(await sentBy({ maxPages: 5, maxSheetRows: 10 }, docx)).toBe(0);
    expect(await sentBy({ maxSheetRows: 10 }, xlsx)).toBe(1);
    expect(await sentBy({ maxSheetRows: 10 }, xlsx)).toBe(0);
  });

  it('a record written before recipes were recorded is converted once more', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    await store.updateFile(file.id, {
      preview_state: JSON.stringify({ status: 'failed', reason: 'PREVIEW_CONVERSION_FAILED', converterVersion: '8.0.0', at: new Date().toISOString() }),
    });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    expect((await settle(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    expect(await stateOf(store, file.id)).toMatchObject({ status: 'ready', recipe: previewRecipe(resolved(), DOCX_TYPE, '8.0.0') });
  });

  it('a stored copy is still answered while the converter is down', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    expect((await settle(mount(adapter, store, { preview: { converterUrl: fake.url } }), URL_ROUTE, { params: { fileId: file.id } })).status).toBe(200);
    // Another process, whose version read fails.
    const door = createPreviewDoor({
      storage: adapter,
      store,
      converter: resolvePreviewConverter({ converterUrl: fake.url }, {}),
      fetchImpl: async () => { throw new TypeError('fetch failed'); },
    });
    for (let ask = 0; ask < 2; ask += 1) {
      expect(await door.prepare((await store.getFile(file.id))!)).toMatchObject({ ok: true, status: 'ready' });
      await wait(5);
    }
  });

  it('a source deleted while its copy is being made leaves no copy behind', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store);
    fake.delayMs = 60;
    const upload = vi.spyOn(adapter, 'upload');
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    await drive(routes, URL_ROUTE, { params: { fileId: file.id } });
    await vi.waitFor(() => expect(fake.conversions()).toHaveLength(1));
    await store.deleteFile(file.id);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledWith(previewDerivedKey(file.id), expect.anything(), expect.anything()));
    await vi.waitFor(async () => expect(await adapter.exists(previewDerivedKey(file.id))).toBe(false));
    expect((await drive(routes, URL_ROUTE, { params: { fileId: file.id } })).status).toBe(404);
  });
});

describe('a timeout is recorded only when the conversion ran alone in this process', () => {
  type Step = { kind: 'pdf'; afterMs?: number } | { kind: 'hang' };

  /** A converter in-process: each conversion takes the next step; `/version` answers 8.0.0. */
  function scripted(steps: Step[]): { fetchImpl: PreviewFetch; sent: () => number } {
    let sent = 0;
    const fetchImpl: PreviewFetch = async (url, init) => {
      if (url.endsWith('/version')) return new Response('8.0.0', { status: 200 });
      sent += 1;
      const step = steps.shift() ?? { kind: 'pdf' };
      return new Promise<Response>((resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        if (step.kind === 'pdf') setTimeout(() => resolve(new Response(FAKE_PDF, { status: 200 })), step.afterMs ?? 0);
      });
    };
    return { fetchImpl, sent: () => sent };
  }

  async function setup(steps: Step[]) {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const converter = scripted(steps);
    const door = createPreviewDoor({
      storage: adapter,
      store,
      converter: resolvePreviewConverter({ converterUrl: 'http://converter.test', timeoutSeconds: 0.2 }, {}),
      fetchImpl: converter.fetchImpl,
    });
    const fresh = async (f: FileRecord) => (await store.getFile(f.id))!;
    return { adapter, store, door, converter, fresh };
  }

  it('a conversion sent AFTER the slow one started makes its timeout unrecorded, on every round', async () => {
    // Each round: the slow file hangs; 50 ms later another file is sent and answered at once.
    const { adapter, store, door, fresh } = await setup([
      { kind: 'hang' }, { kind: 'pdf' },
      { kind: 'hang' }, { kind: 'pdf' },
    ]);
    const slow = await seedFile(adapter, store);
    for (let round = 0; round < 2; round += 1) {
      const other = await seedFile(adapter, store);
      const slowAnswer = settleDoor(door, () => fresh(slow));
      await wait(50);
      expect((await settleDoor(door, () => fresh(other))).ok).toBe(true);
      expect(await slowAnswer).toMatchObject({ ok: false, status: 504, code: 'PREVIEW_CONVERTER_TIMEOUT' });
      pastTheRememberedWindow();
    }
    expect((await fresh(slow)).preview_state ?? null).toBeNull();
  });

  it('a conversion already in flight when the slow one is sent makes its timeout unrecorded, on every round', async () => {
    // Each round: another file is sent first and answered at 100 ms; the slow file is sent at 50 ms and hangs.
    const { adapter, store, door, fresh } = await setup([
      { kind: 'pdf', afterMs: 100 }, { kind: 'hang' },
      { kind: 'pdf', afterMs: 100 }, { kind: 'hang' },
    ]);
    const slow = await seedFile(adapter, store);
    for (let round = 0; round < 2; round += 1) {
      const other = await seedFile(adapter, store);
      const otherAnswer = settleDoor(door, () => fresh(other));
      await wait(50);
      const slowAnswer = await settleDoor(door, () => fresh(slow));
      expect(slowAnswer).toMatchObject({ ok: false, status: 504, code: 'PREVIEW_CONVERTER_TIMEOUT' });
      expect((await otherAnswer).ok).toBe(true);
      pastTheRememberedWindow();
    }
    expect((await fresh(slow)).preview_state ?? null).toBeNull();
  });

  it('any other outcome between two alone timeouts starts the count again', async () => {
    const { adapter, store, door, converter, fresh } = await setup([
      { kind: 'hang' }, { kind: 'pdf' }, { kind: 'hang' }, { kind: 'hang' },
    ]);
    const file = await seedFile(adapter, store);
    expect(await settleDoor(door, () => fresh(file))).toMatchObject({ code: 'PREVIEW_CONVERTER_TIMEOUT' });
    pastTheRememberedWindow();
    expect((await settleDoor(door, () => fresh(file))).ok).toBe(true);
    pastTheRememberedWindow();
    // The PDF is lost, so the next open converts again: one alone timeout after a success is a first.
    await adapter.delete(previewDerivedKey(file.id));
    expect(await settleDoor(door, () => fresh(file))).toMatchObject({ code: 'PREVIEW_CONVERTER_TIMEOUT' });
    expect(readPreviewState((await fresh(file)).preview_state)).toMatchObject({ status: 'ready' });
    pastTheRememberedWindow();
    expect(await settleDoor(door, () => fresh(file))).toMatchObject({ code: 'PREVIEW_CONVERTER_TIMEOUT' });
    expect(readPreviewState((await fresh(file)).preview_state)).toMatchObject({ status: 'failed', reason: 'PREVIEW_CONVERTER_TIMEOUT' });
    expect(converter.sent()).toBe(4);
  });
});

describe('the preview converter configuration', () => {
  it('nothing set is unconfigured', () => {
    expect(resolvePreviewConverter(undefined, {})).toEqual({ state: 'unconfigured' });
  });

  it('options win over the environment, with the defaults for cap and timeout', () => {
    const r = resolvePreviewConverter(
      { converterUrl: 'http://gotenberg:3000/' },
      { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://other:3000' },
    );
    expect(r).toEqual({
      state: 'configured',
      resolved: { url: 'http://gotenberg:3000', credentials: null, maxSourceBytes: 30 * 1024 * 1024, timeoutMs: 25_000, maxPages: 50, maxSheetRows: 1000, maxWorkbookRows: 10_000 },
    });
  });

  it('the environment configures everything', () => {
    const r = resolvePreviewConverter(undefined, {
      OS_STORAGE_PREVIEW_CONVERTER_URL: 'https://convert.example.com',
      OS_STORAGE_PREVIEW_CONVERTER_USERNAME: 'u',
      OS_STORAGE_PREVIEW_CONVERTER_PASSWORD: 'p',
      OS_STORAGE_PREVIEW_MAX_SOURCE_MB: '10',
      OS_STORAGE_PREVIEW_TIMEOUT_SECONDS: '60',
      OS_STORAGE_PREVIEW_MAX_PAGES: '20',
      OS_STORAGE_PREVIEW_MAX_SHEET_ROWS: '500',
      OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS: '2000',
    });
    expect(r).toEqual({
      state: 'configured',
      resolved: { url: 'https://convert.example.com', credentials: { username: 'u', password: 'p' }, maxSourceBytes: 10 * 1024 * 1024, timeoutMs: 60_000, maxPages: 20, maxSheetRows: 500, maxWorkbookRows: 2000 },
    });
  });

  const MISCONFIGURED: Array<[string, Record<string, string>]> = [
    ['credentials inside the URL', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://u:topsecret@gotenberg:3000' }],
    ['a username without a password', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://gotenberg:3000', OS_STORAGE_PREVIEW_CONVERTER_USERNAME: 'u' }],
    ['a password without an address', { OS_STORAGE_PREVIEW_CONVERTER_PASSWORD: 'topsecret' }],
    ['an address that is not http(s)', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'ftp://gotenberg/topsecret' }],
    ['an address with a query', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://gotenberg:3000/?token=topsecret' }],
    ['a page cap that is not a whole number', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://gotenberg:3000', OS_STORAGE_PREVIEW_MAX_PAGES: '2.5' }],
    ['a cap that is not a positive number', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://gotenberg:3000', OS_STORAGE_PREVIEW_MAX_SOURCE_MB: '-1' }],
    ['a sheet row limit that is not a whole number', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://gotenberg:3000', OS_STORAGE_PREVIEW_MAX_SHEET_ROWS: '10.5' }],
    ['a workbook row limit of zero', { OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://gotenberg:3000', OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS: '0' }],
  ];
  for (const [name, env] of MISCONFIGURED) {
    it(`${name} is misconfigured, and the reason carries no secret`, () => {
      const r = resolvePreviewConverter(undefined, env);
      expect(r.state).toBe('misconfigured');
      expect(r.state === 'misconfigured' && r.reason).not.toContain('topsecret');
    });
  }

  it('the type is decided by the recorded MIME type, the extension only for an unspecific one', () => {
    expect(previewableTypeOf({ mime_type: DOCX, name: 'a.bin' })?.ext).toBe('docx');
    expect(previewableTypeOf({ mime_type: 'application/octet-stream', name: 'A.PPTX' })?.ext).toBe('pptx');
    expect(previewableTypeOf({ mime_type: 'application/vnd.ms-excel', name: 'x' })).toMatchObject({ ext: 'xls', spreadsheet: true });
    expect(previewableTypeOf({ mime_type: 'text/html', name: 'evil.docx' })).toBeNull();
    expect(previewableTypeOf({ mime_type: 'application/octet-stream', name: 'page.html' })).toBeNull();
  });

  // objectstack#42588 — [extension, the MIME types it is recorded under, the name it is sent under, spreadsheet, rows cut]
  const MS = 'application/vnd.ms-';
  const OOXML = 'application/vnd.openxmlformats-officedocument.';
  const ODF = 'application/vnd.oasis.opendocument.';
  const MORE_TYPES: Array<[string, string[], string, boolean, boolean]> = [
    ['odt', [`${ODF}text`], 'odt', false, false],
    ['ods', [`${ODF}spreadsheet`], 'ods', true, false],
    ['odp', [`${ODF}presentation`], 'odp', false, false],
    ['rtf', ['application/rtf', 'text/rtf', 'application/x-rtf'], 'rtf', false, false],
    ['pps', [], 'pps', false, false],
    ['ppsx', [`${OOXML}presentationml.slideshow`], 'ppsx', false, false],
    ['docm', [`${MS}word.document.macroEnabled.12`], 'docm', false, false],
    ['xlsm', [`${MS}excel.sheet.macroEnabled.12`], 'xlsm', true, true],
    ['pptm', [`${MS}powerpoint.presentation.macroEnabled.12`], 'pptm', false, false],
    ['dotx', [`${OOXML}wordprocessingml.template`], 'dotx', false, false],
    ['xltx', [`${OOXML}spreadsheetml.template`], 'xltx', true, true],
    ['potx', [`${OOXML}presentationml.template`], 'potx', false, false],
    // The common MIME tables give every .wps file the Microsoft Works type.
    ['wps', ['application/wps-office.wps', 'application/kswps', 'application/vnd.ms-works'], 'wps', false, false],
    // The converter refuses the names .et and .dps, so they go as the Microsoft format they share.
    ['et', ['application/wps-office.et', 'application/kset'], 'xls', true, false],
    ['dps', ['application/wps-office.dps', 'application/ksdps'], 'ppt', false, false],
  ];
  it.each(MORE_TYPES)('.%s is previewable by each type it is recorded under, and by its name', (ext, mimes, sendAs, spreadsheet, cutRows) => {
    const type = { ext, sendAs, spreadsheet, cutRows };
    for (const mime_type of mimes) expect(previewableTypeOf({ mime_type, name: `a.${ext}` }), mime_type).toEqual(type);
    for (const mime_type of ['', null, 'application/octet-stream']) {
      expect(previewableTypeOf({ mime_type, name: `A.${ext.toUpperCase()}` }), String(mime_type)).toEqual(type);
    }
    expect(previewableTypeOf({ mime_type: 'text/html', name: `evil.${ext}` })).toBeNull();
    expect(PREVIEWABLE_EXTENSIONS).toContain(ext);
  });

  it('a .pps recorded as PowerPoint is previewable, and a Works type without a .wps name is not', () => {
    expect(previewableTypeOf({ mime_type: `${MS}powerpoint`, name: 'show.pps' })?.sendAs).toBe('ppt');
    expect(previewableTypeOf({ mime_type: `${MS}works`, name: 'old.wks' })).toBeNull();
  });
});

describe('bytes that are not an Office document are not converted (objectstack#46959)', () => {
  /** Every byte value, so NUL and the control characters with it: what random damage looks like. */
  const DAMAGED = Buffer.from(Array.from({ length: 19_500 }, (_, i) => (i * 167 + 13) % 256));
  const TEXT = Buffer.from('just some plain text\n');
  const OLE = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512)]);
  const ZIP = workbook([sheetXml(3)]);
  const RTF = Buffer.from('{\\rtf1\\ansi Hello\\par}');
  const named = (ext: string) => previewableTypeOf({ mime_type: '', name: `a.${ext}` })!;

  let fake: FakeConverter;
  beforeEach(async () => { fake = await startFakeConverter(); });
  afterEach(async () => { await fake.close(); });

  async function open(bytes: Buffer, over: Partial<FileRecord>) {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedFile(adapter, store, over);
    await adapter.upload(file.key, bytes);
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const ask = () => settle(routes, URL_ROUTE, { params: { fileId: file.id }, headers: { 'accept-language': 'zh-CN' } });
    return { ask, state: async () => readPreviewState((await store.getFile(file.id))?.preview_state) };
  }

  it.each([
    ['random bytes named .docx', DAMAGED, DOCX],
    ['plain text renamed .docx', TEXT, DOCX],
    ['random bytes named .xlsx', DAMAGED, XLSX],
    ['random bytes named .doc', DAMAGED, 'application/msword'],
    ['an empty .docx', Buffer.alloc(0), DOCX],
  ])('%s answers 422 PREVIEW_CONVERSION_FAILED, is recorded, and is never sent', async (_name, bytes, mime_type) => {
    const { ask, state } = await open(bytes, { mime_type });
    const answer = await ask();
    expect([answer.status, answer.body.error.code]).toEqual([422, 'PREVIEW_CONVERSION_FAILED']);
    expect(answer.body.error.userMessage).toBe('此文件无法转换为预览，请下载后查看。');
    expect(await state()).toMatchObject({ status: 'failed', reason: 'PREVIEW_CONVERSION_FAILED' });
    pastTheRememberedWindow();
    expect((await ask()).status).toBe(422);
    expect(fake.conversions()).toEqual([]);
  });

  it('a password-protected .docx, an OLE container, still reaches the converter and answers its own code', async () => {
    fake.answer = RECORDED_FAILURES[0].answer;
    const answer = await (await open(OLE, { mime_type: DOCX })).ask();
    expect(answer.body.error.code).toBe('PREVIEW_PASSWORD_PROTECTED');
    expect(fake.conversions()).toHaveLength(1);
  });

  it('every type takes any of the three containers, and none takes damaged bytes', () => {
    for (const ext of PREVIEWABLE_EXTENSIONS) {
      for (const bytes of [ZIP, OLE, RTF]) expect(looksLikeOfficeFile(bytes, named(ext)), ext).toBe(true);
      expect(looksLikeOfficeFile(DAMAGED, named(ext)), ext).toBe(false);
      expect(looksLikeOfficeFile(TEXT, named(ext)), ext).toBe(ext === 'doc' || ext === 'xls');
    }
  });

  it('what programs export as .xls and .doc still reaches the converter', () => {
    const html = Buffer.from('\ufeff<html><table><tr><td>张三</td><td>42</td></tr></table></html>');
    const xml = Buffer.from('<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook/>');
    const tabs = Buffer.from('Name\tAmount\r\nZhang\t42\r\n');
    const utf16 = Buffer.from('\ufeffName\tAmount\r\n', 'utf16le');
    for (const bytes of [html, xml, tabs, utf16]) {
      expect(looksLikeOfficeFile(bytes, named('xls'))).toBe(true);
      expect(looksLikeOfficeFile(bytes, named('doc'))).toBe(true);
      expect(looksLikeOfficeFile(bytes, named('xlsx'))).toBe(false);
    }
    // A bare BIFF 5 stream, as small report exporters write it.
    const biff = Buffer.from([0x09, 0x08, 0x08, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00, 0x00]);
    expect(looksLikeOfficeFile(biff, named('xls'))).toBe(true);
    expect(looksLikeOfficeFile(biff, named('doc'))).toBe(false);
  });
});

describe('an .xlsx preview is converted from its first rows (objectstack#42573)', () => {
  let fake: FakeConverter;
  beforeEach(async () => { fake = await startFakeConverter(); });
  afterEach(async () => { await fake.close(); });

  async function seedWorkbook(adapter: LocalStorageAdapter, store: StorageMetadataStore, bytes: Buffer, over: Partial<FileRecord> = {}) {
    seq += 1;
    const id = `f-xlsx-${seq}`;
    const rec: FileRecord = { id, key: `user/${id}.xlsx`, name: 'big.xlsx', mime_type: XLSX, size: bytes.length, status: 'committed', ...over };
    await adapter.upload(rec.key, bytes);
    return store.createFile(rec);
  }

  it('a long sheet reaches the converter cut, and both the answer and the record say so', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    // 30,000 rows: far past the 2 MiB of sheets the cut leaves alone.
    const file = await seedWorkbook(adapter, store, workbook([sheetXml(30_000)]));
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });

    const first = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(first.status).toBe(200);
    expect(envelopeViolations(first.body)).toEqual([]);
    expect(first.body.data).toEqual({ status: 'ready', url: expect.any(String), truncation: { maxSheetRows: 1000, maxWorkbookRows: 10_000 } });
    const sent = fake.conversions()[0].body;
    expect(sent.length).toBeLessThan(Number(file.size) / 10);
    expect(readPreviewState((await store.getFile(file.id))?.preview_state)).toMatchObject({
      status: 'ready',
      truncation: { maxSheetRows: 1000, maxWorkbookRows: 10_000 },
    });

    // The stored PDF answers the same, with nothing sent again; the 302 door just redirects.
    const again = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(again.body.data.truncation).toEqual({ maxSheetRows: 1000, maxWorkbookRows: 10_000 });
    expect((await settle(routes, REDIRECT_ROUTE, { params: { fileId: file.id } })).status).toBe(302);
    expect(fake.conversions()).toHaveLength(1);
  });

  it.each([
    ['xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
    ['xltx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.template'],
  ])('a long .%s is the same kind of workbook and is cut the same way', async (ext, mime_type) => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedWorkbook(adapter, store, workbook([sheetXml(30_000)]), { name: `big.${ext}`, mime_type });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.body.data.truncation).toEqual({ maxSheetRows: 1000, maxWorkbookRows: 10_000 });
    expect(fake.conversions()[0].body).toContain(`filename="source.${ext}"`);
    expect(fake.conversions()[0].body.length).toBeLessThan(Number(file.size) / 10);
  });

  it("the host's row limits are the ones applied and reported", async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const file = await seedWorkbook(adapter, store, workbook([sheetXml(30_000)]));
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url, maxSheetRows: 200, maxWorkbookRows: 300 } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.body.data.truncation).toEqual({ maxSheetRows: 200, maxWorkbookRows: 300 });
    expect(fake.conversions()[0].body).not.toContain('row 200 cell 0');
  });

  it('a small workbook reaches the converter byte for byte, and the answer carries no truncation', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const bytes = workbook([sheetXml(500)]);
    const file = await seedWorkbook(adapter, store, bytes);
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.body.data).toEqual({ status: 'ready', url: expect.any(String) });
    expect(fake.conversions()[0].body).toContain(bytes.toString('latin1'));
    expect(readPreviewState((await store.getFile(file.id))?.preview_state)?.truncation).toBeUndefined();
  });

  it('a workbook the cut does not understand is sent as it is, as before', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const bytes = workbook([sheetXml(30_000, { prefix: 'x' })]);
    const file = await seedWorkbook(adapter, store, bytes);
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: file.id } });
    expect(answer.status).toBe(200);
    expect(answer.body.data.truncation).toBeUndefined();
    expect(fake.conversions()[0].body).toContain(bytes.toString('latin1'));
  });

  it('a .docx or an .xls is never rewritten', async () => {
    const adapter = await tmpAdapter();
    const store = new StorageMetadataStore(null);
    const bytes = workbook([sheetXml(30_000)]);
    const xls = await seedWorkbook(adapter, store, bytes, { name: 'old.xls', mime_type: 'application/vnd.ms-excel' });
    const routes = mount(adapter, store, { preview: { converterUrl: fake.url } });
    const answer = await settle(routes, URL_ROUTE, { params: { fileId: xls.id } });
    expect(answer.body.data.truncation).toBeUndefined();
    expect(fake.conversions()[0].body).toContain(bytes.toString('latin1'));
  });
});
