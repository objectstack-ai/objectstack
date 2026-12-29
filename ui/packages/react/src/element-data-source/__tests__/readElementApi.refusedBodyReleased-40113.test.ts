/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 * An answer that declares JSON is read instead, for the sentence the producer
 * marked for the person (`userMessage`), which rides on the rejection
 * (objectstack#44049).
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

  const json = (body: unknown, type = 'application/json') =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 422, headers: { 'Content-Type': type } });
  const rejection = async (response: Response) => {
    const url = freshUrl();
    const error = await readElementApi(url, async () => response).then(() => null, (e: unknown) => e as Error);
    expect(error?.message).toBe(`GET ${url} answered 422.`);
    return error;
  };

  it('carries a refused JSON answer\'s `userMessage`, from the error envelope or a flat body (objectstack#44049)', async () => {
    const enveloped = json({ success: false, error: { code: 'X', message: 'diag', userMessage: 'Install it first.' } });
    expect(await rejection(enveloped)).toHaveProperty('userMessage', 'Install it first.');
    // Read to its end, so the connection is free.
    expect(enveloped.bodyUsed).toBe(true);
    expect(await rejection(json({ code: 'X', message: 'diag', userMessage: 'Flat.' }, 'application/problem+json; charset=utf-8')))
      .toHaveProperty('userMessage', 'Flat.');
  });

  it('CONTROL: an unmarked, blank or unreadable JSON refusal carries none', async () => {
    for (const body of [{ error: { message: 'diag' } }, { error: { userMessage: '  ' } }, { error: 'boom' }, null, '{not json']) {
      expect(await rejection(json(body))).not.toHaveProperty('userMessage');
    }
  });

  it('still reads a 2xx body as JSON', async () => {
    const url = freshUrl();
    const doFetch: ApiFetch = async () =>
      new Response(JSON.stringify({ state: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });

    await expect(readElementApi(url, doFetch)).resolves.toEqual({ state: 'ok' });
  });
});
