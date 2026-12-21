// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Error-envelope conformance for the autonomously-mounted `/api/v1/storage/*`
 * routes (#3675).
 *
 * The route ledgers (#3563 → #3656) audit which routes EXIST and whether the
 * SDK can address them. They say nothing about what comes back, which is how
 * these routes carried green `sdk` rows while emitting a bare
 * `{ error: '<message>' }` — with the code, where one existed at all, as a
 * SIBLING of `error` rather than a field of it — against a contract that
 * declares `{ success: false, error: { code, message } }`.
 *
 * This file closes that gap for the error path, in two directions:
 *   1. every distinct error branch is DRIVEN and its body parsed against the
 *      real `BaseResponseSchema` from `packages/spec` — not a local copy, so
 *      the assertion tracks the contract if the contract moves;
 *   2. the module source is scanned so a NEW route cannot quietly reintroduce
 *      the bare shape. Without (2) this suite only ever covers the branches
 *      that existed the day it was written.
 *
 * The STATIC half — proving no route can bypass the `sendOk` / `sendError` pair
 * — used to be an open-coded regex block right here. #3843 lifted it out to
 * `scripts/check-route-envelope.mjs` (`pnpm check:route-envelope`), which audits
 * EVERY route module in the repo rather than this one package.
 *
 * That move mattered more than deduplication. A per-package scan structurally
 * cannot notice a module nobody thought to convert, and going repo-wide found two
 * immediately — `share-link-routes.ts` (#3983) and the dev-only `hmr-routes.ts`,
 * neither of them in #3843's hand-written survey. It also dropped the regex: the old block stripped
 * comments with `String.replace`, which ate `//` inside string literals and
 * truncated the rest of that line — response writes included — and counted
 * `c.req.json()` (a request READ) as an unenveloped response. The AST has neither
 * bug.
 */

import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BaseResponseSchema, envelopeViolations } from '@objectstack/spec/api';
import type { IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import { LocalStorageAdapter } from './local-storage-adapter.js';
import { StorageMetadataStore } from './metadata-store.js';
import { registerStorageRoutes } from './storage-routes.js';

const BASE = '/api/v1/storage';

interface Captured {
  status: number;
  body: any;
}

function mount(storage: any, store: any, routeOpts: any = {}) {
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
  registerStorageRoutes(http as any, storage, store, { basePath: BASE, ...routeOpts });
  return routes;
}

async function drive(
  routes: Map<string, RouteHandler>,
  method: string,
  path: string,
  req: Partial<IHttpRequest> = {},
): Promise<Captured> {
  const handler = routes.get(`${method}:${path}`);
  if (!handler) throw new Error(`no handler for ${method} ${path}`);
  const captured: Captured = { status: 200, body: undefined };
  const res: any = {
    json(data: any) { captured.body = data; },
    send() {},
    status(code: number) { captured.status = code; return res; },
    header() { return res; },
  };
  await handler(
    { params: {}, query: {}, body: undefined, headers: {}, method, path, ...req } as IHttpRequest,
    res as IHttpResponse,
  );
  return captured;
}

/** A store whose every read throws — drives the `catch` arms. */
const explodingStore = {
  getFile: async () => { throw new Error('boom'); },
  getSession: async () => { throw new Error('boom'); },
  createFile: async () => { throw new Error('boom'); },
} as any;

async function tmpAdapter(): Promise<LocalStorageAdapter> {
  const rootDir = join(tmpdir(), `os-err-env-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(rootDir, { recursive: true });
  return new LocalStorageAdapter({ rootDir, signingSecret: 'test-secret' });
}

async function committedAttachment(store: StorageMetadataStore, id: string, extra: any = {}) {
  await store.createFile({
    id,
    key: `attachments/${id}.bin`,
    name: 'x.bin',
    status: 'committed',
    acl: 'private',
    scope: 'attachments',
    ...extra,
  } as any);
}

describe('storage error envelope (#3675)', () => {
  /**
   * One entry per distinct `code` the routes can emit. `expected` is asserted
   * exactly, so retiring a code without retiring its case fails here rather
   * than silently shrinking coverage.
   */
  const CASES: Array<{ name: string; status: number; code: string; run: () => Promise<Captured> }> = [
    {
      name: 'missing required upload fields',
      status: 400,
      code: 'INVALID_REQUEST',
      run: async () => {
        const routes = mount(await tmpAdapter(), new StorageMetadataStore(null));
        return drive(routes, 'POST', `${BASE}/upload/presigned`, { body: {} });
      },
    },
    {
      name: 'completing an upload for an unknown file',
      status: 404,
      code: 'FILE_NOT_FOUND',
      run: async () => {
        const routes = mount(await tmpAdapter(), new StorageMetadataStore(null));
        return drive(routes, 'POST', `${BASE}/upload/complete`, { body: { fileId: 'nope' } });
      },
    },
    {
      name: 'completing an unknown chunked session',
      status: 404,
      code: 'UPLOAD_SESSION_NOT_FOUND',
      run: async () => {
        const routes = mount(await tmpAdapter(), new StorageMetadataStore(null));
        return drive(routes, 'POST', `${BASE}/upload/chunked/:uploadId/complete`, {
          params: { uploadId: 'nope' },
        });
      },
    },
    {
      name: 'chunk upload with the wrong resume token',
      status: 403,
      code: 'INVALID_RESUME_TOKEN',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await store.createSession({
          id: 'sess-1',
          file_id: 'f-1',
          key: 'user/f-1.bin',
          filename: 'f.bin',
          mime_type: 'application/octet-stream',
          total_size: 10,
          chunk_size: 5,
          total_chunks: 2,
          resume_token: 'the-real-token',
          status: 'in_progress',
        } as any);
        const routes = mount(await tmpAdapter(), store);
        return drive(routes, 'PUT', `${BASE}/upload/chunked/:uploadId/chunk/:chunkIndex`, {
          params: { uploadId: 'sess-1', chunkIndex: '0' },
          headers: { 'x-resume-token': 'wrong' },
        });
      },
    },
    {
      // #7667: `expired` used to be a status nothing wrote and no route
      // enforced — a session past its own `expires_at` kept taking chunks
      // until the TTL sweep deleted the row mid-upload.
      name: 'chunk upload against a session past its own expires_at',
      status: 410,
      code: 'UPLOAD_SESSION_EXPIRED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await store.createSession({
          id: 'sess-gone',
          file_id: 'f-2',
          key: 'user/f-2.bin',
          filename: 'f.bin',
          mime_type: 'application/octet-stream',
          total_size: 10,
          chunk_size: 5,
          total_chunks: 2,
          status: 'in_progress',
          expires_at: new Date(Date.now() - 60_000).toISOString(),
        } as any);
        const routes = mount(await tmpAdapter(), store);
        return drive(routes, 'PUT', `${BASE}/upload/chunked/:uploadId/chunk/:chunkIndex`, {
          params: { uploadId: 'sess-gone', chunkIndex: '0' },
        });
      },
    },
    {
      // #22046: the upload ownership rule's one refusal.
      name: 'committing an upload the caller did not start',
      status: 403,
      code: 'PERMISSION_DENIED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await store.createFile({
          id: 'f-owned',
          key: 'user/f-owned.bin',
          name: 'f.bin',
          status: 'pending',
          owner_id: 'u-uploader',
        });
        const routes = mount(await tmpAdapter(), store, {
          resolveSession: async () => ({ userId: 'u-someone-else' }),
        });
        return drive(routes, 'POST', `${BASE}/upload/complete`, { body: { fileId: 'f-owned' } });
      },
    },
    {
      // #22175: the uploader, acting in another organization than the one the
      // upload was started in.
      name: 'committing an upload after switching active organization',
      status: 409,
      code: 'RESOURCE_CONFLICT',
      run: async () => {
        // An engine-backed store (the stand-in does not scope its writes, so
        // it never answers this); the door refuses before any write, so the
        // engine only ever answers the by-id read.
        const row = {
          id: 'f-started',
          key: 'user/f-started.bin',
          name: 'f.bin',
          status: 'pending',
          owner_id: 'u-uploader',
          organization_id: 'org-start',
        };
        const store = new StorageMetadataStore({ findOne: async () => ({ ...row }) } as any);
        const routes = mount(await tmpAdapter(), store, {
          resolveSession: async () => ({ userId: 'u-uploader', organizationId: 'org-elsewhere' }),
        });
        return drive(routes, 'POST', `${BASE}/upload/complete`, { body: { fileId: 'f-started' } });
      },
    },
    {
      // #22283: the saved `max_upload_mb`, enforced at the upload doors —
      // #22314: the ledger code registered for "too large" under this
      // package's owner key, not the status-derived `VALIDATION_ERROR`.
      name: 'an upload declared over the saved max_upload_mb',
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      run: async () => {
        const routes = mount(await tmpAdapter(), new StorageMetadataStore(null), {
          limitsSnapshot: () => ({ maxUploadMb: { value: 1, authored: true } }),
        });
        return drive(routes, 'POST', `${BASE}/upload/presigned`, {
          body: { filename: 'big.bin', mimeType: 'application/octet-stream', size: 1024 * 1024 + 1 },
        });
      },
    },
    {
      name: 'anonymous upload when a session resolver is wired',
      status: 401,
      code: 'AUTH_REQUIRED',
      run: async () => {
        const routes = mount(await tmpAdapter(), new StorageMetadataStore(null), {
          resolveSession: async () => null,
        });
        return drive(routes, 'POST', `${BASE}/upload/presigned`, { body: {} });
      },
    },
    {
      name: 'denied download of an attachments-scope file',
      status: 403,
      code: 'ATTACHMENT_DOWNLOAD_DENIED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await committedAttachment(store, 'a1');
        const routes = mount(await tmpAdapter(), store, { authorizeFileRead: async () => 'deny' });
        return drive(routes, 'GET', `${BASE}/files/:fileId/url`, { params: { fileId: 'a1' } });
      },
    },
    {
      name: 'denied download of a field-owned file',
      status: 403,
      code: 'FILE_DOWNLOAD_DENIED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await committedAttachment(store, 'fo1', {
          scope: 'user',
          key: 'user/fo1.png',
          ref_object: 'product',
          ref_id: 'p1',
        });
        const routes = mount(await tmpAdapter(), store, { authorizeFileRead: async () => 'deny' });
        return drive(routes, 'GET', `${BASE}/files/:fileId/url`, { params: { fileId: 'fo1' } });
      },
    },
    {
      name: 'unauthenticated download of an attachments-scope file',
      status: 401,
      code: 'AUTH_REQUIRED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await committedAttachment(store, 'a2');
        const routes = mount(await tmpAdapter(), store, {
          authorizeFileRead: async () => 'unauthenticated',
        });
        return drive(routes, 'GET', `${BASE}/files/:fileId/url`, { params: { fileId: 'a2' } });
      },
    },
    {
      // #22431: a file with neither an attachments scope nor a field owner
      // needs a signed-in caller — the same pair as the two 401s above.
      name: 'anonymous download of a file with neither an attachments scope nor a field owner',
      status: 401,
      code: 'AUTH_REQUIRED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await committedAttachment(store, 'u1', { scope: 'user', key: 'user/u1.png' });
        const routes = mount(await tmpAdapter(), store, { resolveSession: async () => null });
        return drive(routes, 'GET', `${BASE}/files/:fileId`, { params: { fileId: 'u1' } });
      },
    },
    {
      name: 'raw upload against an adapter with no token support',
      status: 501,
      code: 'NOT_IMPLEMENTED',
      run: async () => {
        const routes = mount({} as any, new StorageMetadataStore(null));
        return drive(routes, 'PUT', `${BASE}/_local/raw/:token`, { params: { token: 'x' } });
      },
    },
    {
      // #3641: these two used to answer 200/302 with
      // `${basePath}/_local/file/<key>` — a URL no registrar mounts — so a
      // caller followed a link straight into a 404. An adapter that can
      // produce no download URL now says so.
      name: 'download URL from an adapter with neither presigned nor signed URLs',
      status: 501,
      code: 'NOT_IMPLEMENTED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await committedAttachment(store, 'nocap', { scope: 'user', key: 'user/nocap.bin' });
        const routes = mount({} as any, store);
        return drive(routes, 'GET', `${BASE}/files/:fileId/url`, { params: { fileId: 'nocap' } });
      },
    },
    {
      name: 'the redirect twin of the same adapter limitation',
      status: 501,
      code: 'NOT_IMPLEMENTED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await committedAttachment(store, 'nocap2', { scope: 'user', key: 'user/nocap2.bin' });
        const routes = mount({} as any, store);
        return drive(routes, 'GET', `${BASE}/files/:fileId`, { params: { fileId: 'nocap2' } });
      },
    },
    {
      name: 'raw download with a forged token signature',
      status: 401,
      code: 'INVALID_TOKEN',
      run: async () => {
        const routes = mount(await tmpAdapter(), new StorageMetadataStore(null));
        return drive(routes, 'GET', `${BASE}/_local/raw/:token`, { params: { token: 'YWJj.ZGVm' } });
      },
    },
    {
      // The Office preview door with no converter: the file is download-only.
      name: 'a preview with no converter configured',
      status: 404,
      code: 'PREVIEW_NOT_CONFIGURED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await store.createFile({ id: 'pv-off', key: 'user/pv-off.docx', name: 'a.docx', size: 9, status: 'committed' } as any);
        const routes = mount(await tmpAdapter(), store, { preview: {} });
        return drive(routes, 'GET', `${BASE}/files/:fileId/preview/url`, { params: { fileId: 'pv-off' } });
      },
    },
    {
      // Judged before the converter is asked, so its address is never reached.
      name: 'a preview of a type off the previewable list',
      status: 415,
      code: 'PREVIEW_TYPE_UNSUPPORTED',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await store.createFile({ id: 'pv-html', key: 'user/pv-html.html', name: 'a.html', mime_type: 'text/html', size: 9, status: 'committed' } as any);
        const routes = mount(await tmpAdapter(), store, { preview: { converterUrl: 'http://converter.invalid' } });
        return drive(routes, 'GET', `${BASE}/files/:fileId/preview`, { params: { fileId: 'pv-html' } });
      },
    },
    {
      name: 'a preview of a source over the cap',
      status: 413,
      code: 'PREVIEW_SOURCE_TOO_LARGE',
      run: async () => {
        const store = new StorageMetadataStore(null);
        await store.createFile({ id: 'pv-big', key: 'user/pv-big.docx', name: 'a.docx', mime_type: 'application/msword', size: 5 * 1024 * 1024, status: 'committed' } as any);
        const routes = mount(await tmpAdapter(), store, { preview: { converterUrl: 'http://converter.invalid', maxSourceMb: 1 } });
        return drive(routes, 'GET', `${BASE}/files/:fileId/preview/url`, { params: { fileId: 'pv-big' } });
      },
    },
    {
      name: 'an unexpected throw from the metadata store',
      status: 500,
      code: 'INTERNAL',
      run: async () => {
        const routes = mount(await tmpAdapter(), explodingStore);
        return drive(routes, 'GET', `${BASE}/files/:fileId/url`, { params: { fileId: 'whatever' } });
      },
    },
  ];

  for (const c of CASES) {
    it(`${c.name} → ${c.status} ${c.code}, in the declared envelope`, async () => {
      const { status, body } = await c.run();
      expect(status).toBe(c.status);

      // The envelope SKELETON, imported. It is not the whole contract: it declares
      // no `data` and strips unknown keys, so on its own it passes `{ success: true }`
      // and passes a payload duplicated into a stray top-level key. What it DOES
      // catch is the missing `success` flag — the drift this line was added for.
      const parsed = BaseResponseSchema.safeParse(body);
      expect(parsed.success, `body is not a BaseResponse: ${JSON.stringify(body)}`).toBe(true);
      // The declared envelope in full — `safeParse` alone passes a body with no
      // `data`, or a payload duplicated into a stray top-level key (#4049).
      expect(envelopeViolations(body), `not the declared envelope: ${JSON.stringify(body)}`).toEqual([]);

      expect(body.success).toBe(false);
      expect(body.error.code).toBe(c.code);
      expect(typeof body.error.message).toBe('string');
      expect(body.error.message.length).toBeGreaterThan(0);

      // The pre-#3675 shapes, explicitly dead: `error` is no longer a bare
      // string, and the code is no longer a SIBLING of `error`.
      expect(typeof body.error).not.toBe('string');
      expect(body.code).toBeUndefined();
    });
  }
});
