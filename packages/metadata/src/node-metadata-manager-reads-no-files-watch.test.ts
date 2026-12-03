// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `NodeMetadataManager` that reads no metadata files watches none: with
 * `filesystemLoader: false` it starts no watcher even with `watch: true`, and
 * a file event under its root neither drops what it holds nor announces a
 * change. The CONTROL is a manager that reads files: the same event drops the
 * held entry and announces it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { NodeMetadataManager } from './node-metadata-manager.js';

let rootDir: string;
const managers: NodeMetadataManager[] = [];

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'os-reads-no-files-'));
});

afterEach(async () => {
  for (const m of managers.splice(0)) await m.stopWatching();
  await fs.rm(rootDir, { recursive: true, force: true });
});

function manager(readsFiles: boolean): NodeMetadataManager {
  const m = new NodeMetadataManager({ rootDir, watch: true, formats: ['json'], filesystemLoader: readsFiles });
  managers.push(m);
  return m;
}

const watcherOf = (m: NodeMetadataManager) => (m as unknown as { watcher?: unknown }).watcher;

function fireFileEvent(m: NodeMetadataManager, kind: 'added' | 'changed' | 'deleted', filePath: string): Promise<void> {
  return (m as unknown as { handleFileEvent(k: string, p: string): Promise<void> }).handleFileEvent(kind, filePath);
}

async function fileFor(name: string, title: string): Promise<string> {
  await fs.mkdir(path.join(rootDir, 'view'), { recursive: true });
  const filePath = path.join(rootDir, 'view', `${name}.json`);
  await fs.writeFile(filePath, JSON.stringify({ name, title, object: 'account' }));
  return filePath;
}

describe('a manager that reads no metadata files watches none', () => {
  it('starts no watcher with watch on', () => {
    expect(watcherOf(manager(false))).toBeUndefined();
  });

  it('keeps a held item and announces nothing on a file event for its pair', async () => {
    const m = manager(false);
    m.registerInMemory('view', 'held_view', { name: 'held_view', title: 'held', object: 'account' });
    const announced: unknown[] = [];
    m.subscribe('view', (event) => { announced.push(event); });

    for (const kind of ['added', 'changed', 'deleted'] as const) {
      await fireFileEvent(m, kind, await fileFor('held_view', 'on disk'));
    }

    expect(await m.get('view', 'held_view')).toMatchObject({ title: 'held' });
    expect(announced).toEqual([]);
  });

  it('CONTROL: a manager that reads files starts a watcher, drops the held item and announces the event', async () => {
    const m = manager(true);
    expect(watcherOf(m)).toBeDefined();
    m.registerInMemory('view', 'held_view', { name: 'held_view', title: 'held', object: 'account' });
    const announced: unknown[] = [];
    m.subscribe('view', (event) => { announced.push(event); });

    await fireFileEvent(m, 'changed', await fileFor('held_view', 'on disk'));

    expect(await m.get('view', 'held_view')).toMatchObject({ title: 'on disk' });
    expect(announced).toHaveLength(1);
  });
});
