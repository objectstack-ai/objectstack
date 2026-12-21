// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A derived preview PDF lives exactly as long as its source, on both shipped
 * backends: the local adapter over a real directory, and the S3 adapter over a
 * fake bucket that serves Put, Head, Delete and ListObjectsV2 as the service
 * documents them (a delete of a missing key succeeds; `Prefix` is a raw string
 * prefix; keys come back in ascending order).
 *
 * For each backend, a source key and its copy are written through the adapter,
 * the platform's reap guard is run over the row exactly as the retention sweep
 * hands it over, and the store is read back:
 *
 *  - an attachment whose last reference was removed (a `deleted` row, scope
 *    `attachments`);
 *  - a field-owned file its record released (a `deleted` row, scope `user`,
 *    the deployment's collection gate open);
 *  - a pending upload nobody completed.
 *
 * Neither key may be left. A row the guard keeps (a holder appeared) keeps
 * both keys.
 *
 * Then `reconcilePreviewCopies`: a planted copy with no source row is listed
 * with its size; a clean store lists nothing; an adapter that cannot list says
 * so instead of reporting a clean store.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { IStorageService } from '@objectstack/spec/contracts';
import { assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/objectql';

const fakeS3 = vi.hoisted(() => {
  const objects = new Map<string, Buffer>();
  const notFound = () => Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
  function send(name: string, input: Record<string, any>): unknown {
    switch (name) {
      case 'PutObjectCommand':
        objects.set(input.Key, Buffer.isBuffer(input.Body) ? input.Body : Buffer.from(String(input.Body ?? '')));
        return {};
      case 'HeadObjectCommand': {
        const body = objects.get(input.Key);
        if (!body) throw notFound();
        return { ContentLength: body.byteLength, LastModified: new Date('2026-01-01T00:00:00.000Z') };
      }
      case 'DeleteObjectCommand':
        objects.delete(input.Key); // S3 answers a delete of a missing key as done
        return {};
      case 'ListObjectsV2Command': {
        const prefix: string = input.Prefix ?? '';
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const after: string | undefined = input.StartAfter;
        const window = keys.filter((k) => after === undefined || k > after).slice(0, Math.min(input.MaxKeys ?? 1000, 1000));
        return {
          IsTruncated: false,
          KeyCount: window.length,
          Contents: window.map((k) => ({ Key: k, Size: objects.get(k)!.byteLength, LastModified: new Date('2026-01-01T00:00:00.000Z') })),
        };
      }
      default:
        throw new Error(`fake S3 bucket: ${name} is not served by this suite`);
    }
  }
  return { objects, send };
});

vi.mock('@aws-sdk/client-s3', () => {
  const command = (name: string) =>
    class {
      static readonly commandName = name;
      constructor(public readonly input: Record<string, unknown>) {}
    };
  class S3Client {
    constructor(_config: unknown) {}
    async send(cmd: { constructor: { commandName: string }; input: Record<string, unknown> }): Promise<unknown> {
      return fakeS3.send(cmd.constructor.commandName, cmd.input);
    }
  }
  return {
    S3Client,
    PutObjectCommand: command('PutObjectCommand'),
    GetObjectCommand: command('GetObjectCommand'),
    DeleteObjectCommand: command('DeleteObjectCommand'),
    HeadObjectCommand: command('HeadObjectCommand'),
    ListObjectsV2Command: command('ListObjectsV2Command'),
    CreateMultipartUploadCommand: command('CreateMultipartUploadCommand'),
    UploadPartCommand: command('UploadPartCommand'),
    CompleteMultipartUploadCommand: command('CompleteMultipartUploadCommand'),
    AbortMultipartUploadCommand: command('AbortMultipartUploadCommand'),
  };
});

import { LocalStorageAdapter } from './local-storage-adapter.js';
import { S3StorageAdapter } from './s3-storage-adapter.js';
import { createSysFileReapGuard, type AttachmentLifecycleEngine } from './attachment-lifecycle.js';
import { previewDerivedKey } from './preview-door.js';
import { reconcilePreviewCopies, formatPreviewCopyReconciliation } from './preview-copy-reconciliation.js';

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });

/** The two tables the reap guard and the reconciliation read, in memory. */
function tables(seed: { files?: Array<Record<string, unknown>>; attachments?: Array<Record<string, unknown>> } = {}) {
  const data: Record<string, Array<Record<string, unknown>>> = {
    sys_file: [...(seed.files ?? [])],
    sys_attachment: [...(seed.attachments ?? [])],
  };
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object' && '$in' in (v as object)) return ((v as { $in: unknown[] }).$in).includes(row[k]);
      return row[k] === v;
    });
  const engine: AttachmentLifecycleEngine = {
    registerHook() {},
    async find(object, options: any) {
      const rows = (data[object] ?? []).filter((r) => matches(r, options?.where ?? {}));
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
    async findOne(object, options: any) {
      assertEngineFindOnePredicate(object, options);
      return (data[object] ?? []).find((r) => matches(r, options?.where ?? {})) ?? null;
    },
    async update(object, patch: any, options?: any) {
      assertEngineUpdateDispatch(patch, options);
      const row = data[object].find((r) => r.id === patch.id);
      if (row) Object.assign(row, patch);
      return row;
    },
  } as AttachmentLifecycleEngine;
  return { engine, data };
}

interface Backend {
  name: string;
  make(): Promise<{ storage: IStorageService; dispose(): Promise<void> }>;
}

const BACKENDS: Backend[] = [
  {
    name: 'local adapter',
    async make() {
      const rootDir = join(tmpdir(), `os-preview-copy-${randomUUID()}`);
      await fs.mkdir(rootDir, { recursive: true });
      return {
        storage: new LocalStorageAdapter({ rootDir }),
        dispose: () => fs.rm(rootDir, { recursive: true, force: true }),
      };
    },
  },
  {
    name: 'S3 adapter (fake bucket, key-prefixed)',
    async make() {
      fakeS3.objects.clear();
      return {
        storage: new S3StorageAdapter({ bucket: 'preview-bucket', region: 'us-east-1', keyPrefix: 'tenant_a' }),
        dispose: async () => { fakeS3.objects.clear(); },
      };
    },
  },
];

describe.each(BACKENDS)('the preview copy follows its source — $name', (backend) => {
  let dispose: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await dispose?.();
    dispose = undefined;
  });

  async function store(files: Array<{ id: string; key: string }>) {
    const made = await backend.make();
    dispose = made.dispose;
    for (const f of files) {
      await made.storage.upload(f.key, Buffer.from(`source ${f.id}`));
      await made.storage.upload(previewDerivedKey(f.id), Buffer.from(`%PDF copy of ${f.id}`));
    }
    return made.storage;
  }

  const CASES = [
    {
      what: 'an attachment whose last reference was removed, once the reap runs',
      row: { id: 'att1', key: 'attachments/att1.docx', status: 'deleted', scope: 'attachments' },
    },
    {
      what: 'a field-owned file released by its record, once the reap runs',
      row: { id: 'fld1', key: 'user/fld1.xlsx', status: 'deleted', scope: 'user', ref_object: null, ref_id: null },
    },
    {
      what: 'a pending upload that is reclaimed',
      row: { id: 'pend1', key: 'user/pend1.pptx', status: 'pending', scope: 'user' },
    },
  ];

  for (const c of CASES) {
    it(`${c.what}: neither the source key nor the derived key is left`, async () => {
      const storage = await store([{ id: c.row.id, key: c.row.key }]);
      expect(await storage.exists(c.row.key)).toBe(true);
      expect(await storage.exists(previewDerivedKey(c.row.id))).toBe(true);

      const { engine } = tables({ files: [{ ...c.row }] });
      const guard = createSysFileReapGuard(engine, () => storage, silentLogger(), async () => true);
      const confirmed = await guard('sys_file', [{ ...c.row }]);

      expect(confirmed).toEqual([c.row.id]);
      expect(await storage.exists(c.row.key)).toBe(false);
      expect(await storage.exists(previewDerivedKey(c.row.id))).toBe(false);
      const left = await storage.list!('', {});
      expect(left.items.map((i) => i.key)).toEqual([]);
    });
  }

  it('a file never previewed is reaped the same way (the copy that is not there is no failure)', async () => {
    const made = await backend.make();
    dispose = made.dispose;
    await made.storage.upload('attachments/plain.png', Buffer.from('png'));
    const row = { id: 'plain', key: 'attachments/plain.png', status: 'deleted', scope: 'attachments' };
    const logger = silentLogger();
    const confirmed = await createSysFileReapGuard(tables({ files: [{ ...row }] }).engine, () => made.storage, logger)(
      'sys_file',
      [{ ...row }],
    );
    expect(confirmed).toEqual(['plain']);
    expect(await made.storage.exists('attachments/plain.png')).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a row the guard keeps (a reference came back) keeps both keys', async () => {
    const row = { id: 'back1', key: 'attachments/back1.docx', status: 'deleted', scope: 'attachments' };
    const storage = await store([{ id: row.id, key: row.key }]);
    const { engine } = tables({ files: [{ ...row }], attachments: [{ id: 'a1', file_id: 'back1' }] });
    const confirmed = await createSysFileReapGuard(engine, () => storage, silentLogger())('sys_file', [{ ...row }]);
    expect(confirmed).toEqual([]);
    expect(await storage.exists(row.key)).toBe(true);
    expect(await storage.exists(previewDerivedKey(row.id))).toBe(true);
  });

  it('the reconciliation lists a planted copy with no source, with its size, and deletes nothing', async () => {
    const storage = await store([{ id: 'live1', key: 'user/live1.docx' }]);
    const orphanBody = Buffer.from('%PDF orphan');
    await storage.upload(previewDerivedKey('gone1'), orphanBody);
    const { engine } = tables({ files: [{ id: 'live1', key: 'user/live1.docx', status: 'committed' }] });

    const report = await reconcilePreviewCopies(storage, engine);

    expect(report).toMatchObject({
      listed: true,
      copiesScanned: 2,
      orphans: 1,
      orphanBytes: orphanBody.byteLength,
      unrecognizedKeys: [],
      truncated: false,
    });
    expect(report.samples).toEqual([{ key: '_derived/preview/gone1.pdf', fileId: 'gone1', size: orphanBody.byteLength }]);
    expect(await storage.exists(previewDerivedKey('gone1'))).toBe(true);
    expect(formatPreviewCopyReconciliation(report)).toContain('_derived/preview/gone1.pdf');
  });

  it('the reconciliation lists nothing on a clean store', async () => {
    const storage = await store([{ id: 'live1', key: 'user/live1.docx' }, { id: 'live2', key: 'attachments/live2.xlsx' }]);
    const { engine } = tables({
      files: [
        { id: 'live1', key: 'user/live1.docx', status: 'committed' },
        // A tombstoned row is on the reap path; its copy goes with it, so it is not listed.
        { id: 'live2', key: 'attachments/live2.xlsx', status: 'deleted' },
      ],
    });
    const report = await reconcilePreviewCopies(storage, engine);
    expect(report).toMatchObject({ listed: true, copiesScanned: 2, orphans: 0, orphanBytes: 0, samples: [] });
    expect(formatPreviewCopyReconciliation(report)).toContain('Every preview copy has its source file');
  });
});

describe('reconcilePreviewCopies on a store it cannot list', () => {
  it('an adapter with no list() is said so, never reported as clean', async () => {
    const report = await reconcilePreviewCopies({} as Pick<IStorageService, 'list'>, tables().engine);
    expect(report).toMatchObject({ listed: false, copiesScanned: 0, orphans: 0 });
    expect(report.listError).toMatch(/no list\(\)/);
    expect(formatPreviewCopyReconciliation(report)).toMatch(/could not be listed/);
  });

  it('an adapter whose list() refuses on the first page is said so too', async () => {
    const storage = { list: async () => { throw new Error('Active storage adapter does not support list()'); } };
    const report = await reconcilePreviewCopies(storage as unknown as Pick<IStorageService, 'list'>, tables().engine);
    expect(report).toMatchObject({ listed: false });
    expect(report.listError).toContain('does not support list()');
  });

  it('keys under the prefix that are not <fileId>.pdf are reported apart and never counted as orphans', async () => {
    const storage = {
      list: async () => ({
        items: [
          { key: '_derived/preview/notes.txt', size: 3, lastModified: new Date() },
          { key: '_derived/preview/x1.pdf', size: 7, lastModified: new Date() },
        ],
      }),
    };
    const report = await reconcilePreviewCopies(storage as unknown as Pick<IStorageService, 'list'>, tables().engine);
    expect(report).toMatchObject({ listed: true, copiesScanned: 2, orphans: 1, orphanBytes: 7, unrecognizedKeys: ['_derived/preview/notes.txt'] });
  });

  it('maxCopies stops the walk and marks the counts as lower bounds', async () => {
    const storage = {
      list: async () => ({
        items: ['a', 'b', 'c'].map((id) => ({ key: `_derived/preview/${id}.pdf`, size: 1, lastModified: new Date() })),
      }),
    };
    const report = await reconcilePreviewCopies(storage as unknown as Pick<IStorageService, 'list'>, tables().engine, { maxCopies: 2 });
    expect(report).toMatchObject({ listed: true, copiesScanned: 2, orphans: 2, truncated: true });
  });
});
