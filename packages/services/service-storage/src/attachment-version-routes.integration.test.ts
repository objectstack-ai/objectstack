// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The version doors (`GET /attachments/:id/versions`, `POST …/versions/:number/restore`)
 * over the real engine on sqlite with `StorageServicePlugin`'s own gates and
 * hooks (`__tests__/attachment-door-stack.testkit.ts`). The first block runs on
 * both faces of the doors: the routes the plugin mounts on a kernel's
 * `http.server`, and the `file-attachments` service's `handleAttachmentDoor` on
 * a kernel that has none.
 */

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import {
  ALICE,
  BOB,
  CAROL,
  DAVE,
  ERIN,
  ORG,
  SYS,
  bootDoorStack,
  doorFixture,
  stopDoorStack,
  type Answer,
  type DoorStack,
} from './__tests__/attachment-door-stack.testkit.js';
import { MAX_VERSION_NOTE_LENGTH } from './attachment-new-version.js';
import { MAX_ATTACHMENT_VERSIONS } from './attachment-version-rows.js';
import { ATTACHMENT_RESTORE_ROUTE, ATTACHMENT_VERSIONS_ROUTE } from './attachment-version-routes.js';
import type { ICallerFileAttachmentService } from './file-attachment-service.js';

const VERSION = 'sys_attachment_version';
type Row = Record<string, unknown>;

let stack: DoorStack;
const { attachAs, attachmentRow, fileRow } = doorFixture(() => stack);
const service = () => stack.services.get('file-attachments') as ICallerFileAttachmentService & { handleAttachmentDoor(r: Request): Promise<Response> };
const rowsOf = async (attachmentId: string) =>
  ((await stack.engine.find(VERSION, { where: { attachment_id: attachmentId }, context: SYS } satisfies EngineQueryOptions)) as Row[])
    .sort((a, b) => Number(a.version_number) - Number(b.version_number));
const statusOf = async (id: string) => (await fileRow(id))?.status;

let sequence = 0;
async function seed(name: string, over: { owner?: string; status?: string } = {}): Promise<string> {
  const id = `${name}_${(sequence += 1)}`;
  const bytes = Buffer.from(`the bytes of ${id}`);
  await (stack.services.get('storage') as { upload(key: string, bytes: Buffer): Promise<void> }).upload(`attachments/${id}.txt`, bytes);
  await stack.engine.insert('sys_file', {
    id, key: `attachments/${id}.txt`, name: `${id}.txt`, mime_type: 'text/plain', size: bytes.length, scope: 'attachments',
    status: over.status ?? 'pending', owner_id: over.owner ?? ALICE, organization_id: ORG,
  }, { context: SYS });
  return id;
}
/** ALICE's attachment, and BOB's uploads on top of it: `files[n]` is version n + 1. */
async function atVersion(count: number): Promise<{ id: string; files: string[] }> {
  const files = [await seed('v1', { status: 'committed' })];
  const id = await attachAs(ALICE, files[0]!);
  while (files.length < count) {
    files.push(await seed(`v${files.length + 1}`, { owner: BOB }));
    await upload(BOB, id, files[files.length - 1]!);
  }
  return { id, files };
}
const upload = (user: string, attachmentId: string, fileId: string) =>
  service().uploadNewVersionAs({ attachmentId, fileId }, { userId: user, tenantId: ORG } as never);

interface DoorCall { body?: unknown; query?: Record<string, string> }
type Face = (method: 'GET' | 'POST', id: string, number: string | null, user: string | null, call: DoorCall) => Promise<Answer>;

/** The route the plugin mounted, called as an HTTP server calls it. */
const mounted: Face = async (method, id, number, user, call) => {
  const route = number === null ? ATTACHMENT_VERSIONS_ROUTE : ATTACHMENT_RESTORE_ROUTE;
  const handler = stack.routes.get(`${method}:${route}`);
  if (!handler) throw new Error(`no route ${method} ${route}`);
  const answer: Answer = { status: 200, body: undefined };
  const res: any = {
    json(data: unknown) { answer.body = data; return res; },
    send() { return res; },
    status(code: number) { answer.status = code; return res; },
    header() { return res; },
  };
  await handler({
    params: { id, ...(number === null ? {} : { number }) }, query: call.query ?? {}, method, path: route,
    headers: user ? { 'x-test-user': user } : {}, ...('body' in call ? { body: call.body } : {}),
  } as never, res);
  return answer;
};
/** The member the runtime dispatcher forwards to, called with a web-standard request. */
const member: Face = async (method, id, number, user, call) => {
  const query = call.query ? `?${new URLSearchParams(call.query)}` : '';
  const res = await service().handleAttachmentDoor(new Request(
    `http://tenant.example/api/v1/attachments/${id}/versions${number === null ? '' : `/${number}/restore`}${query}`,
    {
      method,
      headers: { ...(user ? { 'x-test-user': user } : {}), ...('body' in call ? { 'content-type': 'application/json' } : {}) },
      ...('body' in call ? { body: JSON.stringify(call.body) } : {}),
    },
  ));
  return { status: res.status, body: await res.json() };
};
let face: Face = mounted;
const list = (id: string, user: string | null, call: DoorCall = {}) => face('GET', id, null, user, call);
const restore = (id: string, number: number | string, user: string | null, call: DoorCall = {}) => face('POST', id, String(number), user, call);
const refusal = (answer: Answer) => ({ status: answer.status, code: answer.body?.error?.code });
const NOT_FOUND = { status: 404, code: 'RECORD_NOT_FOUND' };

afterEach(() => { vi.restoreAllMocks(); });

describe.each([
  { on: "the plugin's own mount", httpServer: true, via: mounted },
  { on: 'a kernel with no http.server', httpServer: false, via: member },
])('the version doors, on $on', ({ httpServer, via }) => {
  beforeAll(async () => {
    face = via;
    stack = await bootDoorStack({ httpServer, posture: 'isolated' });
  });
  afterAll(async () => { await stopDoorStack(stack); });

  it('an attachment never given a version has one, and reads the same as version 1 after the first upload', async () => {
    const { id, files } = await atVersion(1);
    const before = await list(id, ALICE);
    const stored = (await attachmentRow(id)) as Row;
    expect(before, JSON.stringify(before.body)).toMatchObject({ status: 200, body: { success: true } });
    expect(before.body.data).toEqual({
      attachmentId: id,
      versions: [{
        versionNumber: 1, current: true, fileId: files[0], fileName: stored.file_name, mimeType: stored.mime_type, size: stored.size,
        uploadedBy: ALICE, uploadedByName: 'Alice Uploader', uploadedAt: new Date(stored.created_at as string).toISOString(), note: null,
      }],
    });

    const second = await seed('second', { owner: BOB });
    await upload(BOB, id, second);
    const [two, one, ...more] = (await list(id, ALICE)).body.data.versions;
    expect(more).toEqual([]);
    expect(two).toMatchObject({ versionNumber: 2, current: true, fileId: second, uploadedBy: BOB, uploadedByName: 'Bob Editor' });
    expect(one).toEqual({ ...before.body.data.versions[0], current: false });
  });

  it('version 1 keeps the time of the attachment, not of the upload that made it an old version', async () => {
    const { id } = await atVersion(1);
    const attachedAt = '2026-01-05T08:00:00.000Z';
    await stack.engine.getDriverForObject('sys_attachment')!.update('sys_attachment', id, { created_at: attachedAt });
    await upload(BOB, id, await seed('later', { owner: BOB }));
    const [two, one] = (await list(id, ALICE)).body.data.versions;
    expect(one).toMatchObject({ versionNumber: 1, uploadedAt: attachedAt });
    expect(Date.parse(two.uploadedAt)).toBeGreaterThan(Date.parse(attachedAt));
  });

  it('a rename shows on the current version, and the old versions keep their names', async () => {
    const { id, files } = await atVersion(2);
    await service().handleAttachmentDoor(new Request(`http://tenant.example/api/v1/attachments/${id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', 'x-test-user': ALICE }, body: JSON.stringify({ file_name: 'renamed.txt' }),
    }));
    expect((await attachmentRow(id))?.file_name, 'CONTROL the rename landed').toBe('renamed.txt');
    const names = ((await list(id, ALICE)).body.data.versions as Row[]).map((v) => [v.versionNumber, v.fileName]);
    expect(names).toEqual([[2, 'renamed.txt'], [1, `${files[0]}.txt`]]);
  });

  it('restoring version 1 at version 3 makes version 4 of its file, copies nothing and removes nothing', async () => {
    const { id, files } = await atVersion(3);
    const filesBefore = await stack.engine.count('sys_file', { context: SYS } as never);
    const answer = await restore(id, 1, BOB);
    expect(answer, JSON.stringify(answer.body)).toEqual({ status: 200, body: { success: true, data: { fileId: files[0], attachmentId: id, versionNumber: 4 } } });
    expect(await stack.engine.count('sys_file', { context: SYS } as never)).toBe(filesBefore);

    const versions = (await list(id, BOB)).body.data.versions as Row[];
    expect(versions.map((v) => [v.versionNumber, v.fileId, v.current])).toEqual([[4, files[0], true], [3, files[2], false], [2, files[1], false], [1, files[0], false]]);
    expect(versions[0]).toMatchObject({ uploadedBy: BOB, note: 'Restored from version 1', fileName: versions[3]!.fileName, size: versions[3]!.size, mimeType: versions[3]!.mimeType });
    expect(await attachmentRow(id)).toMatchObject({ file_id: files[0], version_number: 4, uploaded_by: ALICE });
    for (const file of files) expect(await fileRow(file)).toMatchObject({ status: 'committed', deleted_at: null });
  });

  it('the note and the file last seen come with the body', async () => {
    const { id, files } = await atVersion(2);
    expect(refusal(await restore(id, 1, BOB, { body: { expectedFileId: files[0] } }))).toEqual({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED' });
    expect((await rowsOf(id)).length).toBe(2);
    expect((await restore(id, 1, BOB, { body: { expectedFileId: files[1], note: 'the signed one' } })).status).toBe(200);
    expect((await list(id, BOB)).body.data.versions[0]).toMatchObject({ versionNumber: 3, note: 'the signed one' });
  });

  it('a reader without edit sees the list, without names they may not read, and is refused the restore', async () => {
    const { id } = await atVersion(2);
    const answer = await list(id, DAVE);
    expect(answer.status).toBe(200);
    expect(answer.body.data.versions.map((v: Row) => [v.uploadedBy, 'uploadedByName' in v])).toEqual([[BOB, false], [ALICE, false]]);
    expect(refusal(await restore(id, 1, DAVE))).toMatchObject({ status: 403 });
    expect((await rowsOf(id)).length).toBe(2);
  });

  it('who cannot read the attachment gets the answer of an id that names none, from both doors', async () => {
    const { id } = await atVersion(2);
    for (const user of [CAROL, ERIN]) {
      expect(refusal(await list(id, user)), user).toEqual(NOT_FOUND);
      expect(refusal(await restore(id, 1, user)), user).toEqual(NOT_FOUND);
    }
    expect(refusal(await list('no_such_attachment', ALICE))).toEqual(NOT_FOUND);
    expect(refusal(await restore('no_such_attachment', 1, ALICE))).toEqual(NOT_FOUND);
    expect((await list(id, null)).status).toBe(401);
    expect((await restore(id, 1, null)).status).toBe(401);
  });

  it('the current version, a number there is none of, and a malformed request are refused, and write nothing', async () => {
    const { id } = await atVersion(2);
    expect(refusal(await restore(id, 2, BOB))).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(refusal(await restore(id, 3, BOB))).toEqual(NOT_FOUND);
    const invalid = { status: 400, code: 'VALIDATION_ERROR' };
    for (const number of ['0', '01', '-1', '1.5', 'latest']) expect(refusal(await restore(id, number, BOB)), number).toEqual(invalid);
    for (const body of [[], 'text', { reason: 'x' }, { note: 5 }, { note: 'n'.repeat(MAX_VERSION_NOTE_LENGTH + 1) }, { expectedFileId: '' }]) {
      expect(refusal(await restore(id, 1, BOB, { body })), JSON.stringify(body).slice(0, 40)).toEqual(invalid);
    }
    expect(refusal(await list(id, BOB, { query: { limit: '1' } }))).toEqual(invalid);
    expect(refusal(await restore(id, 1, BOB, { query: { note: 'x' } }))).toEqual(invalid);
    expect((await rowsOf(id)).length).toBe(2);
  });
});

describe('what is a version, and what keeps its file', () => {
  beforeAll(async () => {
    face = mounted;
    stack = await bootDoorStack({ posture: 'isolated', transactions: false });
  });
  afterAll(async () => { await stopDoorStack(stack); });

  const rowOf = (attachmentId: string, number: number, fileId: string) =>
    stack.engine.insert(VERSION, { attachment_id: attachmentId, version_number: number, file_id: fileId, file_name: `${number}.txt` }, { context: { isSystem: true, tenantId: ORG } as never });
  const listed = async (id: string) => ((await list(id, ALICE)).body.data.versions as Row[]).map((v) => [v.versionNumber, v.fileId, v.current]);

  it('a row above the attachment’s number is an upload that never finished: not listed, and not restored', async () => {
    const { id, files } = await atVersion(2);
    await rowOf(id, 3, await seed('stopped', { status: 'committed' }));
    expect(await listed(id)).toEqual([[2, files[1], true], [1, files[0], false]]);
    expect(refusal(await restore(id, 3, BOB))).toEqual(NOT_FOUND);
  });

  it('an attachment with no number is a single version, whatever row a failed first upload left', async () => {
    const { id, files } = await atVersion(1);
    await rowOf(id, 1, await seed('leftover', { status: 'committed' }));
    expect(await listed(id)).toEqual([[1, files[0], true]]);
  });

  it('an old version whose file is gone is left out, and cannot be restored', async () => {
    const { id, files } = await atVersion(3);
    await stack.engine.update('sys_file', { status: 'deleted' }, { where: { id: files[0]! }, context: SYS });
    expect(await listed(id)).toEqual([[3, files[2], true], [2, files[1], false]]);
    expect(refusal(await restore(id, 1, BOB))).toEqual(NOT_FOUND);
  });

  /** ALICE's attachment at the limit: version 1 names `first`, every other one `middle`. */
  async function full(): Promise<{ id: string; first: string }> {
    const { id, files } = await atVersion(1);
    const middle = await seed('middle', { status: 'committed' });
    for (let number = 1; number <= MAX_ATTACHMENT_VERSIONS; number += 1) await rowOf(id, number, number === 1 ? files[0]! : middle);
    await stack.engine.update('sys_attachment', { file_id: middle, version_number: MAX_ATTACHMENT_VERSIONS }, { where: { id }, context: SYS });
    return { id, first: files[0]! };
  }

  it('version 1, removed past the limit after it was restored, keeps its file', async () => {
    const { id, first } = await full();
    expect((await restore(id, 1, BOB)).body.data.versionNumber).toBe(MAX_ATTACHMENT_VERSIONS + 1);
    expect((await rowsOf(id))[0]!.version_number).toBe(2);
    expect(await fileRow(first)).toMatchObject({ status: 'committed', deleted_at: null });
  });

  /** Hold the first write `matches` picks until `during` is through. */
  function holdBefore(verb: 'insert' | 'update', matches: (object: string, data: Row) => boolean, during: () => Promise<unknown>) {
    const real = (stack.engine[verb] as (...args: any[]) => Promise<unknown>).bind(stack.engine);
    let held = false;
    vi.spyOn(stack.engine, verb).mockImplementation((async (object: string, data: Row, options: unknown) => {
      if (!held && matches(object, data)) {
        held = true;
        await during();
      }
      return real(object, data, options);
    }) as never);
    return () => held;
  }

  it('a new version that lands while a restore is on its way: the restore is refused, and nothing of it stays', async () => {
    const { id, files } = await atVersion(2);
    const other = await seed('other');
    const held = holdBefore('update', (object, data) => object === 'sys_attachment' && data.file_id === files[0], () => upload(ALICE, id, other));
    const answer = await restore(id, 1, BOB);
    vi.restoreAllMocks();
    expect(held()).toBe(true);
    expect(refusal(answer)).toEqual({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED' });
    expect(answer.body.error.message).toContain('restore');
    const now = await listed(id);
    expect(now[0]!.slice(1)).toEqual([other, true]);
    expect(now.slice(1)).toEqual([[2, files[1], false], [1, files[0], false]]);
    expect(await statusOf(files[0]!)).toBe('committed');
    expect((await restore(id, 1, BOB)).status).toBe(200);
  });

  it.each(['before', 'after'])('the limit releases the file of version 1 right %s a restore writes its row: the file is kept', async (when) => {
    const { id, first } = await full();
    const past = await seed('past');
    const signal = () => { let fire!: () => void; return { fired: new Promise<void>((resolve) => { fire = resolve; }), fire: () => fire() }; };
    const [reached, released] = [signal(), signal()];
    // The upload is at 101 and about to remove version 1; the restore reads it, and stops before its own row.
    let restoring!: Promise<Answer>;
    const realDelete = (stack.engine.delete as (...args: any[]) => Promise<unknown>).bind(stack.engine);
    vi.spyOn(stack.engine, 'delete').mockImplementation((async (object: string, options: unknown) => {
      if (object === VERSION && !restoring) {
        restoring = restore(id, 1, BOB);
        await reached.fired;
      }
      return realDelete(object, options);
    }) as never);
    holdBefore('insert', (object, data) => object === VERSION && data.file_id === first, async () => { reached.fire(); await released.fired; });
    const releasing = holdBefore('update', (object, data) => object === 'sys_file' && data.status === 'deleted', async () => {
      if (when === 'after') { released.fire(); await restoring; }
    });
    await upload(ALICE, id, past);
    expect(releasing(), 'CONTROL the limit released the file').toBe(true);
    if (when === 'before') expect(await statusOf(first), 'CONTROL released before the restore writes').toBe('deleted');
    released.fire();
    const answer = await restoring;
    vi.restoreAllMocks();
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(await attachmentRow(id)).toMatchObject({ file_id: first });
    expect(await fileRow(first)).toMatchObject({ status: 'committed', deleted_at: null });
  });
});
