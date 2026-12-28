// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Upload new version" (`POST …/upload/complete` with `newVersionOf`) over the
 * real engine on sqlite, `StorageServicePlugin`'s own gates, hooks and routes
 * (`__tests__/attachment-door-stack.testkit.ts`).
 *
 * The interleavings are forced, never raced: a call is held right before one of
 * its writes until the other call is through. A write of `writeNewVersion` is
 * recognised by what it writes (see {@link stepOf}), so the hold cannot land on
 * a write of the fixture.
 */

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import {
  ALICE,
  BOB,
  CAROL,
  CASE,
  DAVE,
  ERIN,
  ORG,
  OTHER_ORG,
  SYS,
  bootDoorStack,
  doorFixture,
  stopDoorStack,
  type Answer,
  type DoorStack,
} from './__tests__/attachment-door-stack.testkit.js';
import { MAX_ATTACHMENT_VERSIONS } from './attachment-version-rows.js';
import type { ICallerFileAttachmentService } from './file-attachment-service.js';
import { startFakeConverter, type FakeConverter } from './preview-converter.testkit.js';

const VERSION = 'sys_attachment_version';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const COMPLETE = '/api/v1/storage/upload/complete';
type Row = Record<string, unknown>;

/** The writes of one new version, in order. The first is made for an attachment with no version row only. */
const STEPS = ['row of the current file', 'row of the new version', 'commit of the upload', 'move of the attachment'] as const;
type Step = (typeof STEPS)[number];

interface StepWrite { step: Step; user?: unknown; file?: string }

/** Which step a write is, and the upload it belongs to (`null`: the first row names no upload). */
function stepOf(
  verb: string,
  object: string,
  data: Row,
  options: { where?: Row; context?: Row } | undefined,
  uploads: ReadonlySet<string>,
): StepWrite | null {
  if (verb === 'insert' && object === VERSION) {
    const file = String(data.file_id);
    return uploads.has(file)
      ? { step: STEPS[1], file }
      : { step: STEPS[0], user: options?.context?.attributedUserId };
  }
  if (verb === 'update' && object === 'sys_file' && data.status === 'committed') return { step: STEPS[2], file: String(options?.where?.id ?? data.id) };
  if (verb === 'update' && object === 'sys_attachment' && data.version_number !== undefined) return { step: STEPS[3], file: String(data.file_id) };
  return null;
}

let stack: DoorStack;
const { attachAs, attachmentRow, fileRow } = doorFixture(() => stack);
const storage = () => stack.services.get('storage') as { upload(key: string, bytes: Buffer): Promise<void> };
const service = () => stack.services.get('file-attachments') as ICallerFileAttachmentService;
const versionsOf = async (attachmentId: string) =>
  ((await stack.engine.find(VERSION, { where: { attachment_id: attachmentId }, context: SYS } satisfies EngineQueryOptions)) as Row[])
    .sort((a, b) => Number(a.version_number) - Number(b.version_number));
const numbersOf = async (attachmentId: string) => (await versionsOf(attachmentId)).map((row) => row.version_number);
const statusOf = async (id: string) => (await fileRow(id))?.status;

let sequence = 0;
/** A file with bytes: `pending`, as the presigned door and the raw PUT leave an upload, or `committed`. */
async function seed(name: string, over: { owner?: string; status?: string; organizationId?: string } = {}): Promise<string> {
  const id = `${name}_${(sequence += 1)}`;
  const bytes = Buffer.from('PK\u0003\u0004 a pretend office document');
  await storage().upload(`attachments/${id}.docx`, bytes);
  await stack.engine.insert('sys_file', {
    id, key: `attachments/${id}.docx`, name: `${id}.docx`, mime_type: DOCX, size: bytes.length, scope: 'attachments',
    status: over.status ?? 'pending', owner_id: over.owner ?? ALICE, organization_id: over.organizationId ?? ORG,
  }, { context: SYS });
  return id;
}
/** An attachment ALICE uploaded, with no version row, and the file it names. */
async function attached(): Promise<{ attachmentId: string; first: string }> {
  const first = await seed('first', { status: 'committed' });
  return { attachmentId: await attachAs(ALICE, first), first };
}

/** One request on a route the plugin mounted. */
async function call(route: string, user: string | null, req: { body?: unknown; params?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<Answer> {
  const handler = stack.routes.get(route);
  if (!handler) throw new Error(`no route ${route}`);
  const answer: Answer = { status: 200, body: undefined };
  const res: any = {
    json(data: unknown) { answer.body = data; return res; },
    send() { return res; },
    status(code: number) { answer.status = code; return res; },
    header() { return res; },
  };
  const [method, path] = [route.slice(0, route.indexOf(':')), route.slice(route.indexOf(':') + 1)];
  await handler({ params: {}, query: {}, method, path, ...req, headers: { ...(user ? { 'x-test-user': user } : {}), ...req.headers } } as never, res);
  return answer;
}
const complete = (user: string | null, body: Row, headers?: Record<string, string>) => call(`POST:${COMPLETE}`, user, { body, headers });
const newVersion = (user: string, attachmentId: string, fileId: string, over: Row = {}) =>
  complete(user, { fileId, newVersionOf: { attachmentId, ...over } });
const refusal = (answer: Answer) => ({ status: answer.status, code: answer.body?.error?.code });

/** Run `before` ahead of each write of a new version and `after` behind it; once `stopped`, no write is answered. */
function onSteps(
  uploads: readonly string[],
  hooks: { stopped?: () => boolean; beforeTombstone?: (file: string) => Promise<void>; before?: (write: StepWrite) => Promise<void>; after?: (write: StepWrite) => Promise<void> },
) {
  const known = new Set(uploads);
  for (const verb of ['insert', 'update'] as const) {
    const real = (stack.engine[verb] as (...args: any[]) => Promise<unknown>).bind(stack.engine);
    vi.spyOn(stack.engine, verb).mockImplementation((async (object: string, data: Row, options: any) => {
      if (hooks.stopped?.()) throw new Error('gone');
      if (object === 'sys_file' && data.status === 'deleted') await hooks.beforeTombstone?.(String(options?.where?.id ?? data.id));
      const write = stepOf(verb, object, data, options, known);
      if (write) await hooks.before?.(write);
      const result = await real(object, data, options);
      if (write) await hooks.after?.(write);
      return result;
    }) as never);
  }
}

/** What must hold after any call, whatever happened to it: no number twice, and no file a row names given up. */
async function expectSound(attachmentId: string) {
  const attachment = (await attachmentRow(attachmentId)) as Row;
  expect(await statusOf(String(attachment.file_id)), 'the attachment names a committed file').toBe('committed');
  const versions = await versionsOf(attachmentId);
  const numbers = versions.map((row) => row.version_number);
  expect(new Set(numbers).size, `numbers ${numbers.join()}`).toBe(numbers.length);
  for (const row of versions) {
    expect(await fileRow(String(row.file_id)), `version ${row.version_number}`).toMatchObject({ deleted_at: null });
    expect(await statusOf(String(row.file_id)), `version ${row.version_number}`).not.toBe('deleted');
  }
  return attachment;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('a new version of an attachment, at the completion door', () => {
  let converter: FakeConverter;
  beforeAll(async () => {
    converter = await startFakeConverter();
    stack = await bootDoorStack({ preview: { converterUrl: converter.url }, posture: 'isolated' });
  });
  afterAll(async () => {
    await stopDoorStack(stack);
    await converter?.close();
  });

  it('the first new version: rows 1 and 2, the attachment at 2, and the old file kept and downloadable', async () => {
    const { attachmentId, first } = await attached();
    const before = (await attachmentRow(attachmentId)) as Row;
    const upload = await seed('second', { owner: BOB });
    const answer = await newVersion(BOB, attachmentId, upload, { note: 'signed copy', expectedFileId: first });
    expect(answer, JSON.stringify(answer.body)).toMatchObject({ status: 200, body: { success: true, data: { fileId: upload, attachmentId, versionNumber: 2 } } });

    const [one, two, ...more] = await versionsOf(attachmentId);
    expect(more).toEqual([]);
    expect(one).toMatchObject({
      version_number: 1, file_id: first, file_name: before.file_name, size: before.size, mime_type: before.mime_type,
      uploaded_by: ALICE, created_at: before.created_at, organization_id: ORG,
    });
    expect(two).toMatchObject({ version_number: 2, file_id: upload, file_name: `${upload}.docx`, uploaded_by: BOB, note: 'signed copy', organization_id: ORG });

    // The row is the same attachment, at another file.
    const after = (await attachmentRow(attachmentId)) as Row;
    expect(after).toMatchObject({ file_id: upload, file_name: `${upload}.docx`, mime_type: DOCX, version_number: 2 });
    for (const field of ['id', 'uploaded_by', 'created_at', 'parent_object', 'parent_id', 'organization_id']) expect(after[field], field).toEqual(before[field]);

    expect(await fileRow(first)).toMatchObject({ status: 'committed', deleted_at: null });
    // DAVE reads the record and uploaded neither.
    expect((await call('GET:/api/v1/storage/files/:fileId/url', DAVE, { params: { fileId: first } })).status).toBe(200);
  });

  it('the list, the download, the preview and the record file read all answer the new file, in the same place', async () => {
    const { attachmentId } = await attached();
    await attached();
    const list = async () => (await stack.engine.find('sys_attachment', {
      where: { parent_object: CASE, parent_id: stack.caseId }, orderBy: [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }],
    }, { context: { userId: DAVE, tenantId: ORG } } as never)) as Row[];
    const places = (await list()).map((row) => row.id);
    const upload = await seed('newest');
    expect((await newVersion(ALICE, attachmentId, upload)).status).toBe(200);

    const listed = await list();
    expect(listed.map((row) => row.id)).toEqual(places);
    const fileId = String(listed.find((row) => row.id === attachmentId)?.file_id);
    expect(fileId).toBe(upload);
    expect((await call('GET:/api/v1/storage/files/:fileId/url', DAVE, { params: { fileId } })).status).toBe(200);
    const preview = () => call('GET:/api/v1/storage/files/:fileId/preview/url', DAVE, { params: { fileId } });
    // The copy is made on the first ask.
    await vi.waitFor(async () => expect(await preview()).toMatchObject({ status: 200 }), { timeout: 5000, interval: 5 });
    const read = await (service() as unknown as { readRecordFileAs(...args: unknown[]): Promise<Row> })
      .readRecordFileAs(CASE, stack.caseId, { attachmentId }, { userId: DAVE, tenantId: ORG }, { maxBytes: 1024 });
    expect(read).toMatchObject({ fileId: upload });
  });

  it('the next version adds one row, and takes the next number', async () => {
    const { attachmentId, first } = await attached();
    const files = [first];
    for (const number of [2, 3, 4]) {
      files.push(await seed(`v${number}`));
      expect((await newVersion(ALICE, attachmentId, files[number - 1])).body.data.versionNumber).toBe(number);
    }
    expect((await versionsOf(attachmentId)).map((row) => row.file_id)).toEqual(files);
    for (const file of files) expect(await statusOf(file)).toBe('committed');
  });

  it('a file seen last that is not the current one is refused 409, and the same upload completes once it is', async () => {
    const { attachmentId, first } = await attached();
    const [second, late] = [await seed('second'), await seed('late', { owner: BOB })];
    await newVersion(ALICE, attachmentId, second);
    const stale = await newVersion(BOB, attachmentId, late, { expectedFileId: first });
    expect(refusal(stale)).toEqual({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED' });
    expect(stale.body.error.message).toContain('version 2');
    expect(await statusOf(late)).toBe('pending');
    expect(await numbersOf(attachmentId)).toEqual([1, 2]);
    expect((await newVersion(BOB, attachmentId, late, { expectedFileId: second })).body.data.versionNumber).toBe(3);
  });

  it('an attachment a caller cannot reach answers as an id that names none', async () => {
    const { attachmentId } = await attached();
    const upload = await seed('carol', { owner: CAROL });
    const [hidden, unknown] = [await newVersion(CAROL, attachmentId, upload), await newVersion(CAROL, 'att_none', upload)];
    expect(refusal(unknown)).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
    expect(JSON.parse(JSON.stringify(hidden).split(attachmentId).join('att_none'))).toEqual(unknown);

    // ERIN is a member of another organization.
    const elsewhere = await seed('erin', { owner: ERIN, organizationId: OTHER_ORG });
    const [walled, none] = [await newVersion(ERIN, attachmentId, elsewhere), await newVersion(ERIN, 'att_none', elsewhere)];
    expect(refusal(none)).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
    expect(JSON.parse(JSON.stringify(walled).split(attachmentId).join('att_none'))).toEqual(none);
    expect(await numbersOf(attachmentId)).toEqual([]);
    expect(await statusOf(upload)).toBe('pending');
  });

  /** The same caller and upload on both arms: one gate, one answer. */
  const bothArms = async (attachmentId: string, fileId: string, user: string | null, headers?: Record<string, string>) => ({
    attach: refusal(await complete(user, { fileId, attachTo: { parentObject: CASE, parentId: stack.caseId } }, headers)),
    version: refusal(await complete(user, { fileId, newVersionOf: { attachmentId } }, headers)),
  });

  it('a reader who cannot edit the record is refused as attachTo refuses them', async () => {
    const { attachmentId } = await attached();
    const upload = await seed('dave', { owner: DAVE });
    const { attach, version } = await bothArms(attachmentId, upload, DAVE);
    expect(version).toEqual({ status: 403, code: 'ATTACHMENT_PARENT_ACCESS' });
    expect(version).toEqual(attach);
    expect(await numbersOf(attachmentId)).toEqual([]);
    expect(await statusOf(upload)).toBe('pending');
  });

  it('a caller who may not create attachments, as an external member may not, is refused as attachTo refuses them', async () => {
    const { attachmentId } = await attached();
    const upload = await seed('external', { owner: BOB });
    const explain = vi.fn(async () => ({ allowed: false }));
    stack.services.set('security', { explain });
    try {
      const { attach, version } = await bothArms(attachmentId, upload, BOB);
      expect(version).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(version).toEqual(attach);
      expect(explain.mock.calls.map(([request]: any[]) => request)).toEqual(Array(2).fill({ object: 'sys_attachment', operation: 'create' }));
    } finally {
      stack.services.delete('security');
    }
    expect((await newVersion(BOB, attachmentId, upload)).status, 'CONTROL without that refusal').toBe(200);
  });

  it('a request with an API key and no session is refused as attachTo refuses it: the upload doors take a session', async () => {
    const { attachmentId } = await attached();
    const upload = await seed('key', { owner: BOB });
    const { attach, version } = await bothArms(attachmentId, upload, null, { 'x-api-key': 'osk_door_key' });
    expect(version).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
    expect(version).toEqual(attach);
    expect(await statusOf(upload)).toBe('pending');
  });

  it('an object that does not accept files refuses a new version of an attachment it already has', async () => {
    const { attachmentId } = await attached();
    const upload = await seed('closed');
    const schema = stack.engine.getSchema(CASE) as { enable: { files?: boolean } };
    const enable = schema.enable;
    schema.enable = { ...enable, files: false };
    try {
      const { attach, version } = await bothArms(attachmentId, upload, ALICE);
      expect(version).toEqual({ status: 403, code: 'FILES_DISABLED' });
      expect(version).toEqual(attach);
    } finally {
      schema.enable = enable;
    }
    // A definition that cannot be read opts into nothing.
    const getSchema = stack.engine.getSchema.bind(stack.engine);
    const deps = (service() as unknown as { deps: { getEngine(): object } }).deps;
    const engine = deps.getEngine();
    vi.spyOn(deps, 'getEngine').mockReturnValue(new Proxy(engine, {
      get: (target, prop) => prop === 'getSchema'
        ? (name: string) => { if (name === CASE) throw new Error('registry unavailable'); return getSchema(name); }
        : Reflect.get(target, prop, target),
    }));
    expect(refusal(await newVersion(ALICE, attachmentId, upload))).toEqual({ status: 403, code: 'FILES_DISABLED' });
    vi.restoreAllMocks();
    expect(await numbersOf(attachmentId)).toEqual([]);
  });

  it('an upload over the size limit is refused before it exists, so it can be the version of nothing', async () => {
    const start = (size: number) => call('POST:/api/v1/storage/upload/presigned', ALICE, { body: { filename: 'big.docx', mimeType: DOCX, size, scope: 'attachments' } });
    expect(refusal(await start(101 * 1024 * 1024))).toEqual({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
    const started = await start(4);
    expect(started.status).toBe(200);
    const { attachmentId } = await attached();
    const { fileId } = started.body.data;
    // Nothing was sent yet: the same refusal as any completion without bytes.
    expect(refusal(await newVersion(ALICE, attachmentId, fileId))).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    await storage().upload(String((await fileRow(fileId))?.key), Buffer.from('data'));
    expect((await newVersion(ALICE, attachmentId, fileId)).body.data).toMatchObject({ fileId, versionNumber: 2 });
  });

  it('another user’s upload, a completed one and a held one are refused, and write nothing', async () => {
    const { attachmentId, first } = await attached();
    expect(refusal(await newVersion(BOB, attachmentId, await seed('hers')))).toMatchObject({ status: 403 });
    expect(refusal(await newVersion(ALICE, attachmentId, first))).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(refusal(await complete(null, { fileId: await seed('nobody'), newVersionOf: { attachmentId } }))).toMatchObject({ status: 401 });
    expect(await numbersOf(attachmentId)).toEqual([]);
  });

  it('version 101 removes version 1 and tombstones its file', async () => {
    expect(MAX_ATTACHMENT_VERSIONS).toBe(100);
    const { attachmentId, first } = await attached();
    await fillTo(attachmentId, first, MAX_ATTACHMENT_VERSIONS);
    const upload = await seed('past');
    expect((await newVersion(ALICE, attachmentId, upload)).body.data.versionNumber).toBe(MAX_ATTACHMENT_VERSIONS + 1);
    const numbers = await numbersOf(attachmentId);
    expect(numbers).toHaveLength(MAX_ATTACHMENT_VERSIONS);
    expect([numbers[0], numbers[numbers.length - 1]]).toEqual([2, MAX_ATTACHMENT_VERSIONS + 1]);
    expect(await statusOf(first)).toBe('deleted');
    await expectSound(attachmentId);
  });

  it.each(['another version', 'another attachment'])('version 101 keeps the file of version 1 when %s names it', async (holder) => {
    const { attachmentId, first } = await attached();
    await fillTo(attachmentId, first, MAX_ATTACHMENT_VERSIONS, holder === 'another version' ? { 50: first } : {});
    if (holder === 'another attachment') await attachAs(ALICE, first);
    expect((await newVersion(ALICE, attachmentId, await seed('past'))).status).toBe(200);
    expect((await numbersOf(attachmentId))[0]).toBe(2);
    expect(await statusOf(first)).toBe('committed');
  });

  /** Versions 1 to `count`, written as the system: `first` is version 1, and one shared file every other one. */
  async function fillTo(attachmentId: string, first: string, count: number, named: Record<number, string> = {}) {
    const middle = await seed('middle', { status: 'committed' });
    for (let number = 1; number <= count; number += 1) {
      await stack.engine.insert(VERSION, { attachment_id: attachmentId, version_number: number, file_id: named[number] ?? (number === 1 ? first : middle), file_name: 'm.docx' },
        { context: { isSystem: true, tenantId: ORG } });
    }
    await stack.engine.update('sys_attachment', { file_id: middle, version_number: count }, { where: { id: attachmentId }, context: SYS });
  }

  describe('a direct write of file_id through the data API', () => {
    // BOB holds the edit grant on sys_attachment and edits the record.
    const repoint = (attachmentId: string, fileId: string) =>
      stack.engine.update('sys_attachment', { file_id: fileId }, { where: { id: attachmentId }, context: { userId: BOB, tenantId: ORG } });

    it('CONTROL an attachment without versions moves, and its prior file is tombstoned, as before', async () => {
      const { attachmentId, first } = await attached();
      const other = await seed('other', { status: 'committed', owner: BOB });
      await repoint(attachmentId, other);
      expect(await attachmentRow(attachmentId)).toMatchObject({ file_id: other, version_number: null });
      expect(await statusOf(first)).toBe('deleted');
    });

    it('an attachment with versions is refused 409, and nothing is written', async () => {
      const { attachmentId, first } = await attached();
      const second = await seed('second');
      await newVersion(ALICE, attachmentId, second);
      const [before, rows] = [await attachmentRow(attachmentId), await versionsOf(attachmentId)];
      for (const target of [await seed('other', { status: 'committed', owner: BOB }), first]) {
        await expect(repoint(attachmentId, target)).rejects.toMatchObject({ code: 'ATTACHMENT_HAS_VERSIONS', status: 409 });
      }
      expect(await attachmentRow(attachmentId)).toEqual(before);
      expect(await versionsOf(attachmentId)).toEqual(rows);
      expect(await statusOf(first)).toBe('committed');
      expect(await statusOf(second)).toBe('committed');
      // CONTROL its other columns are written as before.
      await stack.engine.update('sys_attachment', { file_id: second, file_name: 'renamed.docx' }, { where: { id: attachmentId }, context: { userId: BOB, tenantId: ORG } });
      expect((await attachmentRow(attachmentId))?.file_name).toBe('renamed.docx');
    });
  });
});

describe.each([
  { engine: 'an engine with transactions', transactions: undefined },
  { engine: 'an engine whose driver declares none', transactions: false as const },
])('new versions that meet, or stop halfway, on $engine', ({ transactions }) => {
  beforeAll(async () => { stack = await bootDoorStack({ posture: 'isolated', transactions }); });
  afterAll(async () => { await stopDoorStack(stack); });

  /** An attachment with no version row yet, or already at version 2. */
  const starting = async (versioned: boolean) => {
    const { attachmentId } = await attached();
    if (versioned) expect((await newVersion(ALICE, attachmentId, await seed('second'))).status).toBe(200);
    return { attachmentId, at: versioned ? 2 : 1 };
  };

  /** One of the two is the next version, the other is refused 409 and can be completed again. */
  const expectOneWinner = async (attachmentId: string, answers: ReadonlyArray<{ user: string; file: string; answer: Answer }>, label: string) => {
    const statuses = answers.map(({ answer }) => answer.status);
    expect([...statuses].sort(), `${label} ${JSON.stringify(answers.map((a) => a.answer.body))}`).toEqual([200, 409]);
    const winner = answers.find(({ answer }) => answer.status === 200)!;
    const loser = answers.find(({ answer }) => answer.status === 409)!;
    expect(loser.answer.body.error.code, label).toBe('ATTACHMENT_VERSION_CHANGED');
    const attachment = await expectSound(attachmentId);
    expect(attachment, label).toMatchObject({ file_id: winner.file, version_number: winner.answer.body.data.versionNumber });
    expect(await fileRow(loser.file), label).toMatchObject({ status: 'pending', deleted_at: null });
    expect((await versionsOf(attachmentId)).map((row) => row.file_id), label).not.toContain(loser.file);
    const again = await newVersion(loser.user, attachmentId, loser.file);
    expect(again.status, `${label} ${JSON.stringify(again.body)}`).toBe(200);
    expect(again.body.data.versionNumber).toBeGreaterThan(Number(winner.answer.body.data.versionNumber));
    await expectSound(attachmentId);
  };

  /** Hold `file`'s call right before `step`; `reached` settles there, and `release` lets it go on. */
  const gate = () => {
    let arrive!: () => void;
    let release!: () => void;
    return { reached: new Promise<void>((r) => { arrive = r; }), opened: new Promise<void>((r) => { release = r; }), arrive: () => arrive(), release: () => release() };
  };

  if (transactions === false) {
    it.each([false, true])('two completions, each held before each of its writes: one wins, the other is refused (versioned: %s)', async (versioned) => {
      const steps = STEPS.slice(versioned ? 1 : 0);
      for (const holdA of steps) {
        for (const holdB of [...steps, null]) {
          const label = `A before "${holdA}", B before "${holdB ?? 'nothing'}"`;
          const { attachmentId } = await starting(versioned);
          const [fileA, fileB] = [await seed('a', { owner: ALICE }), await seed('b', { owner: BOB })];
          const [atA, atB] = [gate(), gate()];
          onSteps([fileA, fileB], {
            before: async ({ step, user, file }) => {
              if (step === holdA && (file === fileA || user === ALICE)) { atA.arrive(); await atA.opened; }
              if (step === holdB && (file === fileB || user === BOB)) { atB.arrive(); await atB.opened; }
            },
          });
          const a = newVersion(ALICE, attachmentId, fileA);
          await Promise.race([atA.reached, a]);
          const b = newVersion(BOB, attachmentId, fileB);
          // B may be refused before it gets to its hold.
          await Promise.race([atB.reached, b]);
          atA.release();
          const answerA = await a;
          atB.release();
          const answerB = await b;
          vi.restoreAllMocks();
          await expectOneWinner(attachmentId, [{ user: ALICE, file: fileA, answer: answerA }, { user: BOB, file: fileB, answer: answerB }], label);
        }
      }
    }, 60_000);

    it('a refused upload that goes back to pending while the winner releases its file stays pending', async () => {
      const { attachmentId } = await starting(true);
      const [winner, loser] = [await seed('winner', { owner: ALICE }), await seed('loser', { owner: BOB })];
      const [releasing, moving] = [gate(), gate()];
      onSteps([winner, loser], {
        beforeTombstone: async (file) => { if (file === loser) { releasing.arrive(); await releasing.opened; } },
        before: async ({ step, file }) => {
          if (step === STEPS[3] && file === loser) { moving.arrive(); await moving.opened; }
        },
      });
      const b = newVersion(BOB, attachmentId, loser);
      await moving.reached;
      // The winner passes the loser's row, removes it, and stops right before it releases the file.
      const a = newVersion(ALICE, attachmentId, winner);
      await releasing.reached;
      moving.release();
      const answerB = await b;
      expect(await statusOf(loser), 'CONTROL taken back before the release is written').toBe('pending');
      releasing.release();
      const answerA = await a;
      vi.restoreAllMocks();
      await expectOneWinner(attachmentId, [{ user: ALICE, file: winner, answer: answerA }, { user: BOB, file: loser, answer: answerB }], 'release');
    });

    /** Point the attachment at another file by hand, as BOB, who holds the edit grant. */
    const repoint = async (attachmentId: string) =>
      stack.engine.update('sys_attachment', { file_id: await seed('byhand', { owner: BOB, status: 'committed' }) },
        { where: { id: attachmentId }, context: { userId: BOB, tenantId: ORG } });
    const expectFirstFileKept = async (attachmentId: string, first: string) => {
      expect((await versionsOf(attachmentId)).map((row) => [row.version_number, row.file_id])).toEqual([[1, first]]);
      expect(await fileRow(first)).toMatchObject({ status: 'committed', deleted_at: null });
      await expectSound(attachmentId);
    };

    it('a direct write of file_id that lands before the row of the current file: the file that row names is kept', async () => {
      const { attachmentId, first } = await attached();
      const upload = await seed('late');
      const at = gate();
      onSteps([upload], { before: async ({ step }) => { if (step === STEPS[0]) { at.arrive(); await at.opened; } } });
      const call = newVersion(ALICE, attachmentId, upload);
      await at.reached;
      await repoint(attachmentId);
      expect(await statusOf(first), 'CONTROL nothing held it yet').toBe('deleted');
      at.release();
      expect(refusal(await call)).toEqual({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED' });
      vi.restoreAllMocks();
      await expectFirstFileKept(attachmentId, first);
    });

    it('a direct write of file_id whose release lands after that row: the file is kept too', async () => {
      const { attachmentId, first } = await attached();
      const upload = await seed('late');
      const [at, releasing] = [gate(), gate()];
      onSteps([upload], {
        beforeTombstone: async (file) => { if (file === first) { releasing.arrive(); await releasing.opened; } },
        before: async ({ step }) => { if (step === STEPS[0]) { at.arrive(); await at.opened; } },
      });
      const call = newVersion(ALICE, attachmentId, upload);
      await at.reached;
      const moved = repoint(attachmentId);
      await releasing.reached;
      at.release();
      expect(refusal(await call)).toEqual({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED' });
      releasing.release();
      await moved;
      vi.restoreAllMocks();
      await expectFirstFileKept(attachmentId, first);
    });
  } else {
    it('an attachment that came back to the file a call read, at another version, is refused to that call', async () => {
      const { attachmentId } = await starting(true);
      const current = String((await attachmentRow(attachmentId))?.file_id);
      const upload = await seed('late');
      const real = stack.engine.transaction.bind(stack.engine) as (...args: any[]) => Promise<unknown>;
      vi.spyOn(stack.engine, 'transaction').mockImplementationOnce((async (...args: any[]) => {
        // Version 9 names the file of version 2 again.
        await stack.engine.insert(VERSION, { attachment_id: attachmentId, version_number: 9, file_id: current, file_name: 'back.docx' }, { context: { isSystem: true, tenantId: ORG } });
        await stack.engine.update('sys_attachment', { version_number: 9 }, { where: { id: attachmentId }, context: SYS });
        return real(...args);
      }) as never);
      expect(refusal(await newVersion(ALICE, attachmentId, upload))).toEqual({ status: 409, code: 'ATTACHMENT_VERSION_CHANGED' });
      expect(await attachmentRow(attachmentId)).toMatchObject({ file_id: current, version_number: 9 });
      expect(await numbersOf(attachmentId)).toEqual([1, 2, 9]);
      expect(await statusOf(upload)).toBe('pending');
    });

    it.each([false, true])('two completions that read the same version: the second to write is refused (versioned: %s)', async (versioned) => {
      // One connection writes at a time here, so the only place to meet is
      // between the reads of one call and its transaction.
      const { attachmentId } = await starting(versioned);
      const [fileA, fileB] = [await seed('a', { owner: ALICE }), await seed('b', { owner: BOB })];
      const at = gate();
      const real = stack.engine.transaction.bind(stack.engine) as (...args: any[]) => Promise<unknown>;
      let held = false;
      vi.spyOn(stack.engine, 'transaction').mockImplementation((async (...args: any[]) => {
        if (!held) { held = true; at.arrive(); await at.opened; }
        return real(...args);
      }) as never);
      const a = newVersion(ALICE, attachmentId, fileA);
      await at.reached;
      const answerB = await newVersion(BOB, attachmentId, fileB);
      at.release();
      const answerA = await a;
      vi.restoreAllMocks();
      expect(answerB.status).toBe(200);
      await expectOneWinner(attachmentId, [{ user: ALICE, file: fileA, answer: answerA }, { user: BOB, file: fileB, answer: answerB }], 'A second');
    });
  }

  it.each(STEPS)('a fault right after the %s: the attachment stands, and the same upload completes', async (failing) => {
    const { attachmentId } = await starting(false);
    const upload = await seed('faulted');
    onSteps([upload], { after: async ({ step }) => { if (step === failing) throw new Error('the connection dropped'); } });
    const answer = await newVersion(ALICE, attachmentId, upload);
    vi.restoreAllMocks();
    const landed = transactions === false && failing === STEPS[3];
    // Where nothing rolls back, the last write stands and only its answer was lost.
    expect(answer.status).toBe(landed ? 200 : 500);
    const attachment = await expectSound(attachmentId);
    expect(attachment.version_number ?? null).toBe(landed ? 2 : null);
    if (landed) return;
    expect(await fileRow(upload)).toMatchObject({ status: 'pending', deleted_at: null });
    const again = await newVersion(ALICE, attachmentId, upload);
    expect(again.body.data, JSON.stringify(again.body)).toMatchObject({ attachmentId, fileId: upload, versionNumber: 2 });
    expect(await numbersOf(attachmentId)).toEqual([1, 2]);
    await expectSound(attachmentId);
  });

  if (transactions === false) {
    it.each(STEPS)('a process that stops right after the %s: every file a row names is kept, and the next upload is a version', async (last) => {
      const { attachmentId, first } = await attached();
      const upload = await seed('stopped');
      // From here on nothing this call asks of the database is answered.
      let stopped = false;
      for (const verb of ['findOne', 'find', 'delete'] as const) {
        const real = (stack.engine[verb] as (...args: any[]) => Promise<unknown>).bind(stack.engine);
        vi.spyOn(stack.engine, verb).mockImplementation((async (...args: any[]) => {
          if (stopped) throw new Error('gone');
          return real(...args);
        }) as never);
      }
      onSteps([upload], { stopped: () => stopped, after: async ({ step }) => { if (step === last) { stopped = true; throw new Error('gone'); } } });
      expect((await newVersion(ALICE, attachmentId, upload)).status).toBe(500);
      vi.restoreAllMocks();

      const moved = last === STEPS[3];
      expect(await expectSound(attachmentId)).toMatchObject(moved ? { file_id: upload, version_number: 2 } : { file_id: first, version_number: null });
      const next = await seed('next', { owner: BOB });
      const answer = await newVersion(BOB, attachmentId, next);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      expect(await expectSound(attachmentId)).toMatchObject({ file_id: next, version_number: answer.body.data.versionNumber });
      // The upload that never became a version is gone from the rows, and the first file is not.
      expect((await versionsOf(attachmentId)).map((row) => row.file_id)).toEqual(moved ? [first, upload, next] : [first, next]);
    });
  }

  it('an attachment deleted meanwhile answers 404, and leaves no version row and no file held', async () => {
    const { attachmentId, first } = await attached();
    const upload = await seed('orphan');
    const real = stack.engine.transaction.bind(stack.engine) as (...args: any[]) => Promise<unknown>;
    vi.spyOn(stack.engine, 'transaction').mockImplementationOnce((async (...args: any[]) => {
      await stack.engine.delete('sys_attachment', { where: { id: attachmentId }, context: SYS });
      return real(...args);
    }) as never);
    const answer = await newVersion(ALICE, attachmentId, upload);
    expect(refusal(answer), JSON.stringify(answer.body)).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
    expect(await versionsOf(attachmentId)).toEqual([]);
    expect(await statusOf(first)).toBe('deleted');
    expect(await statusOf(upload)).toBe('pending');
  });
});
