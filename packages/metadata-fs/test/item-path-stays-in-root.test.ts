// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An item read or written by name stays inside the store's root, under its
 * own type directory.
 *
 * Inputs come from tables. `get()` answers the ordinary miss, and `put()` /
 * `delete()` refuse before touching the disk. The CONTROL is an ordinary
 * name, read and written in the same store.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { MetaRef } from '@objectstack/metadata-core';
import { FileSystemRepository } from '../src/index.js';

const MARKER = 'not-an-item-marker';

describe('FileSystemRepository: an item read or written by name stays inside the store root', () => {
  let base: string;
  let root: string;
  let repo: FileSystemRepository | undefined;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'objectstack-fs-root-'));
    root = path.join(base, 'store');
    await fs.mkdir(path.join(root, 'view'), { recursive: true });
    await fs.writeFile(path.join(base, 'beside.json'), JSON.stringify({ label: MARKER }));
    await fs.writeFile(path.join(root, 'at_root.json'), JSON.stringify({ label: MARKER }));
    await fs.writeFile(path.join(root, 'view', '.dotted.json'), JSON.stringify({ label: MARKER }));
    await fs.writeFile(path.join(root, 'view', '....json'), JSON.stringify({ label: MARKER }));
    await fs.mkdir(path.join(root, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(root, 'node_modules', 'pkg.json'), JSON.stringify({ label: MARKER }));
    await fs.symlink(path.join(base, 'beside.json'), path.join(root, 'view', 'link_a.json'));
    await fs.mkdir(path.join(base, 'beside_dir'), { recursive: true });
    await fs.symlink(path.join(base, 'beside_dir'), path.join(root, 'link_type'));
    await fs.symlink(path.join(base, 'beside_dir'), path.join(root, 'view', 'link_b'));
    repo = new FileSystemRepository({ root, org: 'system', disableWatch: true });
    await repo.start();
  });

  afterEach(async () => {
    if (repo) await repo.close().catch(() => undefined);
    repo = undefined;
    await fs.rm(base, { recursive: true, force: true });
  });

  const ref = (type: string, name: string): MetaRef => ({ org: 'system', type: type as MetaRef['type'], name });

  it.each([
    ['read 1', 'view', '../../beside'],
    ['read 2', 'view', '../at_root'],
    ['read 3', 'view', '.dotted'],
    ['read 4', 'view', '...'],
    ['read 5', 'view', 'link_a'],
    ['read 6', 'node_modules', 'pkg'],
    ['read 7', '..', 'beside'],
    ['read 8', '..', 'store/at_root'],
    ['read 9', '', 'at_root'],
  ])('%s is a miss', async (_label, type, name) => {
    const got = await repo!.get(ref(type, name));
    expect(got).toBeNull();
  });

  it.each([
    ['write 1', 'view', '../../escaped'],
    ['write 2', 'view', '../escaped'],
    ['write 3', '..', 'escaped'],
    ['write 4', 'view', '.escaped'],
    ['write 5', 'node_modules', 'escaped'],
  ])('%s: put() and delete() refuse and write nothing', async (_label, type, name) => {
    await expect(repo!.put(ref(type, name), { label: 'x' }, { parentVersion: null, actor: null }))
      .rejects.toThrow(/cannot store/);
    await expect(repo!.delete(ref(type, name), { parentVersion: null, actor: null } as never))
      .rejects.toThrow(/cannot store/);
    const left = [...(await fs.readdir(base)), ...(await fs.readdir(root))];
    expect(left.some((entry) => entry.startsWith('escaped'))).toBe(false);
  });

  it.each([
    ['link write 1', 'link_type', 'escaped'],
    ['link write 2', 'view', 'link_b/escaped'],
    ['link write 3', 'view', 'link_b/new_dir/escaped'],
  ])('%s: put() refuses a directory that leaves the root once links are followed, and writes nothing there', async (_label, type, name) => {
    await expect(repo!.put(ref(type, name), { label: 'x' }, { parentVersion: null, actor: null }))
      .rejects.toThrow(/cannot store/);
    expect(await fs.readdir(path.join(base, 'beside_dir'))).toEqual([]);
  });

  it('CONTROL: an ordinary name is written and read back under its type directory', async () => {
    const put = await repo!.put(ref('view', 'plain_view'), { label: 'ok' }, { parentVersion: null, actor: null });
    expect((await repo!.get(ref('view', 'plain_view')))?.body).toEqual({ label: 'ok' });
    await expect(fs.access(path.join(root, 'view', 'plain_view.json'))).resolves.toBeUndefined();
    expect(put.version).toBeTruthy();
  });
});
