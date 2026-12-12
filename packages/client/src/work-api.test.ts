// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40996] `work.tasks.delete` / `work.notes.delete`: the SDK face of the
 * owner's delete doors `DELETE /api/v1/work/tasks/:id` and
 * `DELETE /api/v1/work/notes/:id`. Each sends one DELETE to its own door with
 * the id path-encoded and no body, answers the envelope's `data`, and a
 * refusal rejects with the door's `code` and `httpStatus`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackClient } from './index';

function clientAnswering(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    headers: new Headers(),
  });
  return { client: new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock }), fetchMock };
}

describe('[#40996] work — the task and note owner delete doors', () => {
  for (const [door, path] of [['tasks', '/api/v1/work/tasks'], ['notes', '/api/v1/work/notes']] as const) {
    it(`work.${door}.delete DELETEs ${path}/:id, path-encoded, and answers the data`, async () => {
      const { client, fetchMock } = clientAnswering(200, { success: true, data: { id: 'r 1/2', deleted: true } });
      await expect(client.work[door].delete('r 1/2')).resolves.toEqual({ id: 'r 1/2', deleted: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(new URL(url).pathname).toBe(`${path}/r%201%2F2`);
      expect(init.method).toBe('DELETE');
      expect(init.body).toBeUndefined();
    });
  }

  it('another member\'s row: rejects with the door\'s PERMISSION_DENIED and 403', async () => {
    const { client } = clientAnswering(403, {
      success: false,
      error: { code: 'PERMISSION_DENIED', message: "You cannot delete this task: it is another member's task." },
    });
    await expect(client.work.tasks.delete('t_1')).rejects.toMatchObject({ code: 'PERMISSION_DENIED', httpStatus: 403 });
  });

  it('a row the caller cannot read: rejects with RECORD_NOT_FOUND and 404', async () => {
    const { client } = clientAnswering(404, {
      success: false,
      error: { code: 'RECORD_NOT_FOUND', message: 'No note n_1.' },
    });
    await expect(client.work.notes.delete('n_1')).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', httpStatus: 404 });
  });
});
