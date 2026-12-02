// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An item read or written by name stays inside the store's root, under its
 * own type directory.
 *
 * A readable JSON file sits beside the root; `get()` by a name or type that
 * would leave `<root>/<type>/` answers the ordinary miss, and `put()` /
 * `delete()` refuse before touching the disk. The CONTROL is an ordinary
 * name, read and written in the same store.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { MetaRef } from '@objectstack/metadata-core';
import { FileSystemRepository } from '../src/index.js';

const MARKER = 'outside-root-marker';

describe('FileSystemRepository: an item read or written by name stays inside the store root', () => {
  let base: string;
  let root: string;
  let repo: FileSystemRepository | undefined;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'objectstack-fs-root-'));
    root = path.join(base, 'store');
    await fs.mkdir(path.join(root, 'view'), { recursive: true });
    await fs.writeFile(path.join(base, 'outside.json'), JSON.stringify({ label: MARKER }));
    await fs.writeFile(path.join(root, 'root_level.json'), JSON.stringify({ label: MARKER }));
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
    ['view', '../../outside'],
    ['view', '../root_level'],
    ['view', '/tmp/outside'],
    ['view', '..\\..\\outside'],
    ['..', 'outside'],
    ['..', 'store/root_level'],
    ['', 'root_level'],
  ])('get(%j, %j) is a miss', async (type, name) => {
    const got = await repo!.get(ref(type, name));
    expect(got).toBeNull();
  });

  it.each([
    ['view', '../../escaped'],
    ['view', '../escaped'],
    ['..', 'escaped'],
  ])('put(%j, %j) and delete() refuse and write nothing', async (type, name) => {
    await expect(repo!.put(ref(type, name), { label: 'x' }, { parentVersion: null, actor: null }))
      .rejects.toThrow(/cannot store/);
    await expect(repo!.delete(ref(type, name), { parentVersion: null, actor: null } as never))
      .rejects.toThrow(/cannot store/);
    const left = [...(await fs.readdir(base)), ...(await fs.readdir(root))];
    expect(left.some((entry) => entry.startsWith('escaped'))).toBe(false);
  });

  it('CONTROL: an ordinary name is written and read back under its type directory', async () => {
    const put = await repo!.put(ref('view', 'plain_view'), { label: 'ok' }, { parentVersion: null, actor: null });
    expect((await repo!.get(ref('view', 'plain_view')))?.body).toEqual({ label: 'ok' });
    await expect(fs.access(path.join(root, 'view', 'plain_view.json'))).resolves.toBeUndefined();
    expect(put.version).toBeTruthy();
  });
});
