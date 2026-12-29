/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38270 — the byte upload is retried only on a transient failure.
 *
 * `createObjectStackUploadAdapter` sends the file's bytes in step 2 of the
 * presigned flow, on the fetch path (no `onProgress`) or the XHR path (an
 * `onProgress` and an `XMLHttpRequest`). Both used to retry every failure but
 * an abort, so a storage refusal that cannot change on a resend — 403 (an
 * expired signature), 413 (too large), 401 `INVALID_TOKEN` (an expired local
 * upload token) — sent the whole file three more times before the same error
 * reached the user.
 *
 * Now a refusal is retried only when its status is in `TRANSIENT_STATUS`
 * (`@object-ui/types`, the one definition of "not now"); a failure with no HTTP
 * answer is retried as before, and an abort never is. The refusal carries its
 * status and, when the answer was the declared envelope, the server's code.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { createObjectStackUploadAdapter } from './upload-adapter';

const BASE = 'http://fake-38270.test';
const STORAGE = `${BASE}/api/v1/storage`;
const PUT_URL = `${STORAGE}/_local/raw/tok-1`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** One byte-PUT answer: a status (with an optional envelope code), or a thrown network error. */
type PutAnswer = { status: number; code?: string } | 'network-error';

function envelope(answer: { status: number; code?: string }): string {
  return JSON.stringify({ success: false, error: { code: answer.code ?? 'REFUSED', message: 'refused' } });
}

/**
 * A fake storage service: presign and complete always succeed; each byte PUT
 * takes the next answer from `puts` (the last one repeats). `putCount` is how
 * many byte requests reached it.
 */
function fakeStorage(puts: PutAnswer[]) {
  let putCount = 0;
  const nextPut = (): PutAnswer => puts[Math.min(putCount++, puts.length - 1)];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === `${STORAGE}/upload/presigned` && method === 'POST') {
      return json({ success: true, data: { uploadUrl: PUT_URL, fileId: 'file_1' } });
    }
    if (url === PUT_URL && method === 'PUT') {
      const answer = nextPut();
      if (answer === 'network-error') throw new TypeError('Failed to fetch');
      if (answer.status >= 200 && answer.status < 300) return new Response(null, { status: answer.status });
      return new Response(envelope(answer), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === `${STORAGE}/upload/complete` && method === 'POST') {
      return json({ success: true, data: {} });
    }
    return json({ success: false, error: { code: 'ENDPOINT_NOT_FOUND' } }, 404);
  }) as typeof fetch;
  return { fetchImpl, nextPut, putCount: () => putCount };
}

/**
 * A stand-in `XMLHttpRequest` that answers each `send` from the same fake
 * storage's byte-PUT answers, so the XHR path is driven the way the fetch path
 * is. A network error fires `onerror`, as a browser does.
 */
function fakeXhrClass(storage: ReturnType<typeof fakeStorage>) {
  return class FakeXhr {
    status = 0;
    responseText = '';
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
      onprogress: null,
    };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private url = '';
    open(_method: string, url: string) {
      this.url = url;
    }
    setRequestHeader() {}
    abort() {
      queueMicrotask(() => this.onabort?.());
    }
    send() {
      if (this.url !== PUT_URL) throw new Error(`unexpected XHR to ${this.url}`);
      const answer = storage.nextPut();
      queueMicrotask(() => {
        if (answer === 'network-error') {
          this.onerror?.();
          return;
        }
        this.status = answer.status;
        if (answer.status < 200 || answer.status >= 300) this.responseText = envelope(answer);
        this.onload?.();
      });
    }
  };
}

const file = () => new File(['hello'], 'hello.txt', { type: 'text/plain' });

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Both byte-upload paths, driven through the same fake storage. */
const paths = [
  {
    name: 'fetch path',
    setup(_storage: ReturnType<typeof fakeStorage>) {
      // No `onProgress`: the adapter sends the bytes through the injected fetch.
      return {};
    },
  },
  {
    name: 'XHR path',
    setup(storage: ReturnType<typeof fakeStorage>) {
      vi.stubGlobal('XMLHttpRequest', fakeXhrClass(storage));
      return { onProgress: () => {} };
    },
  },
] as const;

describe.each(paths)('byte upload retry — $name', (path) => {
  it('a 413 refusal makes one byte request and throws its status and code at once', async () => {
    const storage = fakeStorage([{ status: 413, code: 'FILE_TOO_LARGE' }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    const err = await adapter.upload(file(), { ...opts, retryDelayMs: 1 }).catch((e: unknown) => e);

    expect(storage.putCount()).toBe(1);
    expect(err).toMatchObject({ status: 413, code: 'FILE_TOO_LARGE' });
  });

  it('a 403 refusal (expired signature) makes one byte request', async () => {
    const storage = fakeStorage([{ status: 403 }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    const err = await adapter.upload(file(), { ...opts, retryDelayMs: 1 }).catch((e: unknown) => e);

    expect(storage.putCount()).toBe(1);
    expect(err).toMatchObject({ status: 403 });
  });

  it('a 401 INVALID_TOKEN (expired local upload token) makes one byte request', async () => {
    const storage = fakeStorage([{ status: 401, code: 'INVALID_TOKEN' }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    const err = await adapter.upload(file(), { ...opts, retryDelayMs: 1 }).catch((e: unknown) => e);

    expect(storage.putCount()).toBe(1);
    expect(err).toMatchObject({ status: 401, code: 'INVALID_TOKEN' });
  });

  it('a 500 is not retried (TRANSIENT_STATUS leaves it out)', async () => {
    const storage = fakeStorage([{ status: 500 }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    const err = await adapter.upload(file(), { ...opts, retryDelayMs: 1 }).catch((e: unknown) => e);

    expect(storage.putCount()).toBe(1);
    expect(err).toMatchObject({ status: 500 });
  });

  it('a 503 is retried, and the upload succeeds on the next attempt', async () => {
    const storage = fakeStorage([{ status: 503 }, { status: 200 }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    const result = await adapter.upload(file(), { ...opts, retryDelayMs: 1 });

    expect(storage.putCount()).toBe(2);
    expect(result.meta).toMatchObject({ fileId: 'file_1' });
  });

  it('a 503 that never clears is sent 1 + maxRetries times, then throws its status', async () => {
    const storage = fakeStorage([{ status: 503 }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    const err = await adapter.upload(file(), { ...opts, maxRetries: 3, retryDelayMs: 1 }).catch((e: unknown) => e);

    expect(storage.putCount()).toBe(4);
    expect(err).toMatchObject({ status: 503 });
  });

  it('a network error (no HTTP answer) is still retried', async () => {
    const storage = fakeStorage(['network-error', { status: 200 }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });

    await adapter.upload(file(), { ...opts, retryDelayMs: 1 });

    expect(storage.putCount()).toBe(2);
  });

  it('an abort during a retry wait is not retried', async () => {
    const storage = fakeStorage([{ status: 503 }]);
    const opts = path.setup(storage);
    const adapter = createObjectStackUploadAdapter({ baseUrl: BASE, fetchImpl: storage.fetchImpl });
    const controller = new AbortController();

    const pending = adapter
      .upload(file(), { ...opts, signal: controller.signal, retryDelayMs: 50 })
      .catch((e: unknown) => e);
    // The first byte request answers 503; abort while the adapter waits to retry.
    await vi.waitFor(() => expect(storage.putCount()).toBe(1));
    controller.abort();
    const err = await pending;

    expect((err as DOMException).name).toBe('AbortError');
    expect(storage.putCount()).toBe(1);
  });
});
