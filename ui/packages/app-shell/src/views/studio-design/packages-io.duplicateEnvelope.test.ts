// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `duplicatePackage` hands back the OPERATION's answer, not the ENVELOPE's.
 *
 * `POST /packages/:id/duplicate` is served only by the runtime dispatcher, and
 * that door always wraps: `deps.success(result)` answers
 * `{ status: 200, body: { success: true, data } }`. So the top-level `success`
 * is `true` by construction on every 200, and reading it classifies every 200
 * as a complete success. The operation's own verdict lives one level down in
 * `data`, computed server-side as `failed.length === 0 && copied.length > 0`.
 *
 * Two outcomes answer HTTP 200 while the duplicate did not wholly succeed:
 * PARTIAL (`failed.length > 0`, whose `error` strings are the only place the
 * reason is stated) and EMPTY (nothing copied, nothing named as failed). Both
 * created the copy's package, so neither is a rejection (objectstack#43598):
 * the whole answer reaches the caller, whose dialog
 * (`DuplicatePackageOutcome.test.tsx`) says what happened. Only a refused
 * request rejects.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { duplicatePackage } from './packages-io';

/** The dispatcher's success envelope: the operation result under `data`. */
function envelope(data: unknown, status = 200) {
  return { headers: new Headers(), ok: status >= 200 && status < 300, status, json: async () => ({ success: true, data }) } as unknown as Response;
}

/** The dispatcher's error envelope — top-level, with no `data` to unwrap. */
function errorEnvelope(status: number, message: string) {
  return {
    headers: new Headers(), ok: false,
    status,
    json: async () => ({ success: false, error: { message, code: 'PERMISSION_DENIED', status } }),
  } as unknown as Response;
}

function stubFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('duplicatePackage — the operation answer lives under `data`', () => {
  const ANSWERS = {
    whole: {
      success: true, copiedCount: 1, failedCount: 0, targetPackageId: 'com.example.leave-copy',
      copied: [{ type: 'object', name: 'leave_copy_request' }], failed: [],
      notes: [{ type: 'form', name: 'leave_copy_request.apply', code: 'form_public_link_removed', publicLink: '/forms/leave' }],
    },
    partial: {
      success: false, copiedCount: 7, failedCount: 1, targetPackageId: 'com.example.leave-copy',
      copied: [], failed: [{ type: 'view', name: 'leave_list', error: 'the source item does not convert' }],
    },
    empty: { success: false, copiedCount: 0, failedCount: 0, targetPackageId: 'com.example.leave-copy', copied: [], failed: [] },
  };

  it.each(Object.entries(ANSWERS))('hands back a %s duplicate as answered, its own `success` and not the envelope\'s', async (_kind, answer) => {
    const fetchMock = stubFetch(envelope(answer));
    await expect(duplicatePackage('com.example.leave', 'com.example.leave-copy')).resolves.toEqual(answer);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a 200 that carries no answer, rather than calling it a success', async () => {
    stubFetch(envelope(undefined));
    await expect(duplicatePackage('a.b.c', 'a.b.d')).rejects.toThrow('HTTP 200');
  });

  it('still surfaces the error envelope message on a non-2xx', async () => {
    stubFetch(errorEnvelope(403, 'Permission denied: manage_metadata is required'));

    await expect(duplicatePackage('a.b.c', 'a.b.d')).rejects.toThrow(
      'Permission denied: manage_metadata is required',
    );
  });

  it('falls back to the status when a non-2xx carries no readable body', async () => {
    stubFetch({
      headers: new Headers(), ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON at position 0');
      },
    } as unknown as Response);

    await expect(duplicatePackage('a.b.c', 'a.b.d')).rejects.toThrow('HTTP 502');
  });

  it('posts the target id and name to the duplicate route', async () => {
    const fetchMock = stubFetch(envelope({ success: true, copiedCount: 1, failedCount: 0, copied: [{}], failed: [] }));

    await duplicatePackage('com.example.leave', 'com.example.leave-copy', 'Leave (copy)');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/packages/com.example.leave/duplicate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ targetPackageId: 'com.example.leave-copy', targetName: 'Leave (copy)' }),
      }),
    );
  });
});
