/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A refused element-API read releases its response body (objectstack#40113).
 *
 * The reader throws on a non-2xx answer without reading it. A body that is
 * neither read nor cancelled keeps the connection open, so a page whose nav
 * `dataSource` binding is refused never reaches network idle. These cases pin
 * that the refused body's stream is cancelled before the read fails, that the
 * failure reads as before, and that a host fetch answering a Response-like
 * without a `body` still fails the same way.
 *
 * Each case uses its own URL: `readElementApi` shares a pending request per URL
 * for the life of the module.
 */

import { describe, expect, it } from 'vitest';
import type { ApiFetch } from '../../context/SchemaRendererContext';
import { readElementApi } from '../useElementApiDataSource';

let urlSeq = 0;
function freshUrl(): string {
  urlSeq += 1;
  return `/api/v1/refused-body-probe/${urlSeq}`;
}

/** A response whose body stream records whether it was cancelled. */
function refusedResponse(status: number): { response: Response; cancelled: () => boolean } {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"error":{"code":"NOT_FOUND"}}'));
      // Left open on purpose: a server still sending is what holds the page.
    },
    cancel() {
      cancelled = true;
    },
  });
  return { response: new Response(stream, { status }), cancelled: () => cancelled };
}

describe('readElementApi releases a refused body (objectstack#40113)', () => {
  for (const status of [401, 403, 404, 503]) {
    it(`cancels the body of a ${status} answer and fails with the same message`, async () => {
      const url = freshUrl();
      const { response, cancelled } = refusedResponse(status);
      const doFetch: ApiFetch = async () => response;

      await expect(readElementApi(url, doFetch)).rejects.toThrow(`GET ${url} answered ${status}.`);
      expect(cancelled()).toBe(true);
    });
  }

  it('fails the same way when the host fetch answers a Response-like without a body', async () => {
    const url = freshUrl();
    const doFetch: ApiFetch = async () => ({ ok: false, status: 404 }) as unknown as Response;

    await expect(readElementApi(url, doFetch)).rejects.toThrow(`GET ${url} answered 404.`);
  });

  it('still reads a 2xx body as JSON', async () => {
    const url = freshUrl();
    const doFetch: ApiFetch = async () =>
      new Response(JSON.stringify({ state: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });

    await expect(readElementApi(url, doFetch)).resolves.toEqual({ state: 'ok' });
  });
});
