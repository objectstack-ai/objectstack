/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An upload that becomes the next version of an attachment (objectstack#46526):
 * what the completion call sends, what the result says, and that a refused
 * completion can be made again without sending the bytes again.
 */

import { describe, it, expect } from 'vitest';

import { completeAttachmentVersion, createObjectStackUploadAdapter } from './upload-adapter';

function storage(complete: () => Response) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input);
    calls.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    if (path.endsWith('/upload/presigned')) {
      return new Response(JSON.stringify({ data: { uploadUrl: '/put/f2', fileId: 'f2' } }), { status: 200 });
    }
    return path.endsWith('/upload/complete') ? complete() : new Response('{}', { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls, completions: () => calls.filter((c) => c.path.endsWith('/upload/complete')).map((c) => c.body) };
}

const file = () => new File(['hello'], 'contract.pdf', { type: 'application/pdf' });
const accepted = () => new Response(JSON.stringify({ data: { fileId: 'f2', attachmentId: 'a1', versionNumber: 3 } }), { status: 200 });
const newVersionOf = { attachmentId: 'a1', note: 'Signed copy', expectedFileId: 'f1' };

describe('a new version of an attachment (objectstack#46526)', () => {
  it('is named in the completion call, and the result says which version it became', async () => {
    const { fetchImpl, completions } = storage(accepted);
    const result = await createObjectStackUploadAdapter({ fetchImpl, scope: 'attachments', newVersionOf }).upload(file());
    expect(completions()).toEqual([{ fileId: 'f2', newVersionOf }]);
    expect(result.meta).toEqual({ fileId: 'f2', scope: 'attachments', attachmentId: 'a1', versionNumber: 3 });
  });

  it('a refusal carries the pending file, which completes later with no second upload', async () => {
    const answers = [
      new Response(JSON.stringify({ error: { code: 'ATTACHMENT_VERSION_CHANGED', message: 'moved' } }), { status: 409 }),
      accepted(),
    ];
    const { fetchImpl, calls, completions } = storage(() => answers.shift()!);
    const refusal = await createObjectStackUploadAdapter({ fetchImpl, newVersionOf })
      .upload(file())
      .catch((err: unknown) => err);
    expect(refusal).toMatchObject({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED', fileId: 'f2' });

    const sent = calls.length;
    const next = { ...newVersionOf, expectedFileId: 'theirs' };
    await expect(completeAttachmentVersion({ fetchImpl, baseUrl: 'https://api.test/' }, 'f2', next)).resolves.toEqual({
      attachmentId: 'a1',
      versionNumber: 3,
    });
    expect(calls.slice(sent).map((c) => c.path)).toEqual(['https://api.test/api/v1/storage/upload/complete']);
    expect(completions()[1]).toEqual({ fileId: 'f2', newVersionOf: next });
  });

  it('an upload that names no attachment completes with its file alone', async () => {
    const { fetchImpl, completions } = storage(accepted);
    const result = await createObjectStackUploadAdapter({ fetchImpl }).upload(file());
    expect(completions()).toEqual([{ fileId: 'f2' }]);
    expect(result.meta).toEqual({ fileId: 'f2', scope: undefined });
  });
});
