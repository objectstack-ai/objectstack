// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `deleteFileBytes` is the only place this package deletes a `sys_file`'s
 * bytes, because it is the only place that also deletes the file's derived
 * preview PDF. The copy has no row, so a site that deletes the source with a
 * bare `storage.delete(...)` leaves the copy in storage for good, and nothing
 * that walks rows can find it again.
 *
 * Half 1 pins the function: source first, a failed source delete thrown with
 * the copy untouched, a failed copy delete logged and never thrown.
 *
 * Half 2 pins the call sites: a source scan of this package's runtime files
 * fails on any `storage.delete(` outside `file-byte-delete.ts`, and the scan
 * is shown to fail on a planted bare `storage.delete(row.key)`.
 */

import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deleteFileBytes } from './file-byte-delete.js';
import { previewDerivedKey } from './preview-door.js';

const HERE = dirname(fileURLToPath(import.meta.url));

describe('deleteFileBytes', () => {
  it('deletes the source key, then the preview copy derived from the file id', async () => {
    const storage = { delete: vi.fn(async () => {}) };
    const logger = { warn: vi.fn() };
    await deleteFileBytes(storage, { id: 'f1', key: 'attachments/f1.docx' }, logger);
    expect(storage.delete.mock.calls).toEqual([['attachments/f1.docx'], [previewDerivedKey('f1')]]);
    expect(previewDerivedKey('f1')).toBe('_derived/preview/f1.pdf');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a numeric id names the same copy as its string form', async () => {
    const storage = { delete: vi.fn(async () => {}) };
    await deleteFileBytes(storage, { id: 42, key: 'user/42.xlsx' }, { warn: vi.fn() });
    expect(storage.delete.mock.calls[1]).toEqual(['_derived/preview/42.pdf']);
  });

  it('a failed source delete is thrown and the copy is not touched, so the retry takes both', async () => {
    const storage = { delete: vi.fn(async () => { throw new Error('S3 down'); }) };
    const logger = { warn: vi.fn() };
    await expect(deleteFileBytes(storage, { id: 'f1', key: 'user/f1.docx' }, logger)).rejects.toThrow('S3 down');
    expect(storage.delete.mock.calls).toEqual([['user/f1.docx']]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a failed copy delete is logged with its key and never thrown: it does not keep the source', async () => {
    const storage = {
      delete: vi.fn(async (key: string) => {
        if (key.startsWith('_derived/')) throw new Error('S3 down');
      }),
    };
    const logger = { warn: vi.fn() };
    await expect(deleteFileBytes(storage, { id: 'f1', key: 'user/f1.docx' }, logger)).resolves.toBeUndefined();
    expect(storage.delete.mock.calls).toEqual([['user/f1.docx'], ['_derived/preview/f1.pdf']]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toContain('_derived/preview/f1.pdf');
    expect(logger.warn.mock.calls[0][0]).toContain('S3 down');
  });
});

/** The one file allowed to call `storage.delete(` on a file's key. */
const ALLOWED = new Set(['file-byte-delete.ts']);

/**
 * Lines that delete through a storage service by hand. `storage` is the name
 * every call site in this package gives the service (the parameter, the
 * `getStorage()` result, the plugin's field); the swappable wrapper's own
 * `this.inner.delete` and the start-up probe's `target.delete(probeKey)` are
 * not file deletes and do not match.
 */
function bareStorageDeletes(source: string): string[] {
  const hits: string[] = [];
  source.split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    if (/\bstorage\??\.delete\s*\(/.test(line) || /getStorage\(\)\??\.delete\s*\(/.test(line)) {
      hits.push(`${i + 1}: ${line.trim()}`);
    }
  });
  return hits;
}

function runtimeFiles(): string[] {
  return readdirSync(HERE).filter(
    (name) => name.endsWith('.ts') && !/\.(test|spec)\.ts$/.test(name) && !name.endsWith('.testkit.ts') && !name.endsWith('.d.ts'),
  );
}

describe('every byte delete of a sys_file goes through deleteFileBytes', () => {
  it('no runtime file of this package calls storage.delete( outside file-byte-delete.ts', () => {
    const offenders: string[] = [];
    for (const name of runtimeFiles()) {
      if (ALLOWED.has(name)) continue;
      for (const hit of bareStorageDeletes(readFileSync(join(HERE, name), 'utf8'))) offenders.push(`${name}:${hit}`);
    }
    expect(
      offenders,
      'A bare storage.delete of a file key leaves its preview PDF copy behind. Call deleteFileBytes instead.',
    ).toEqual([]);
  });

  it('the scan reads the files that delete bytes today (it is not passing over nothing)', () => {
    const files = runtimeFiles();
    for (const name of ['attachment-lifecycle.ts', 'file-attachment-service.ts', 'record-file-access.ts']) {
      expect(files).toContain(name);
      expect(readFileSync(join(HERE, name), 'utf8')).toContain('deleteFileBytes(storage');
    }
    // The function itself: the source, then the copy.
    expect(bareStorageDeletes(readFileSync(join(HERE, 'file-byte-delete.ts'), 'utf8'))).toHaveLength(2);
  });

  it('fails on a planted bare storage.delete(row.key)', () => {
    const planted = [
      'export async function reap(storage: IStorageService, row: { key: string }) {',
      '  // storage.delete(row.key) in a comment is not a call',
      '  await storage.delete(row.key);',
      '  await this.storage?.delete(fresh.key);',
      '  await getStorage()?.delete(key);',
      '}',
    ].join('\n');
    expect(bareStorageDeletes(planted)).toEqual([
      '3: await storage.delete(row.key);',
      '4: await this.storage?.delete(fresh.key);',
      '5: await getStorage()?.delete(key);',
    ]);
  });
});
