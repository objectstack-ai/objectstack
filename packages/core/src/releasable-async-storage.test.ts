// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it } from 'vitest';
import { ReleasableAsyncLocalStorage } from './releasable-async-storage.js';

/** Node 22's own flag for "on the process-wide list". Node 24 has no list and no flag. */
const listed = (storage: unknown): boolean => (storage as { enabled?: boolean }).enabled === true;
const hasList = typeof (AsyncLocalStorage.prototype as { _enable?: unknown })._enable === 'function';

function deferred() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { open, opened };
}

describe('ReleasableAsyncLocalStorage', () => {
  it('reads and answers like the storage it extends', async () => {
    const storage = new ReleasableAsyncLocalStorage<string>();
    expect(storage.getStore()).toBeUndefined();
    expect(storage.run('a', (x: number, y: number) => `${storage.getStore()}${x + y}`, 1, 2)).toBe('a3');
    expect(await storage.run('a', async () => {
      await null;
      const inner = await storage.run('b', async () => { await null; return storage.getStore(); });
      const outside = storage.exit(() => storage.getStore());
      return [inner, outside, storage.getStore()];
    })).toEqual(['b', undefined, 'a']);
    expect(() => storage.run('a', () => { throw new Error('sync'); })).toThrow('sync');
    await expect(storage.run('a', async () => { await null; throw new Error('async'); })).rejects.toThrow('async');
  });

  it('keeps the store of every run in flight when it is released', async () => {
    const storage = new ReleasableAsyncLocalStorage<string>();
    const gate = deferred();
    const outer = storage.run('outer', async () => {
      const inner = await storage.run('inner', async () => { await gate.opened; return storage.getStore(); });
      await null;
      return [inner, storage.getStore()];
    });
    storage.release();
    // Another run settling meanwhile must not take the store of the first.
    await storage.run('other', async () => { await null; });
    gate.open();
    expect(await outer).toEqual(['inner', 'outer']);
  });

  it('serves a run that arrives after the release', async () => {
    const storage = new ReleasableAsyncLocalStorage<string>();
    storage.release();
    expect(await storage.run('late', async () => { await null; return storage.getStore(); })).toBe('late');
  });

  // Cloudflare Workers has the method, and it always throws.
  it('releases and keeps serving where the runtime cannot disable a storage', async () => {
    class OnWorkers<T> extends ReleasableAsyncLocalStorage<T> {
      override disable(): void { throw new Error('asyncLocalStorage.disable() is not implemented'); }
    }
    const storage = new OnWorkers<string>();
    const gate = deferred();
    const running = storage.run('running', async () => { await gate.opened; return storage.getStore(); });
    expect(() => storage.release()).not.toThrow();
    gate.open();
    expect(await running).toBe('running');
    expect(() => storage.release()).not.toThrow();
    expect(storage.run('sync', () => storage.getStore())).toBe('sync');
    expect(await storage.run('late', async () => { await null; return storage.getStore(); })).toBe('late');
    await expect(storage.run('late', async () => { await null; throw new Error('own'); })).rejects.toThrow('own');
  });

  describe.runIf(hasList)('on Node 22\'s process-wide list', () => {
    it('leaves it at once when nothing runs, and stays on it unreleased', async () => {
      const storage = new ReleasableAsyncLocalStorage<string>();
      await storage.run('a', async () => { await null; });
      expect(listed(storage)).toBe(true);
      storage.release();
      expect(listed(storage)).toBe(false);
    });

    it('leaves it when the last run settles, however that run ends', async () => {
      const storage = new ReleasableAsyncLocalStorage<string>();
      const one = deferred();
      const two = deferred();
      const first = storage.run('one', async () => { await one.opened; throw new Error('one'); });
      const second = storage.run('two', () => two.opened);
      storage.release();
      one.open();
      await expect(first).rejects.toThrow('one');
      expect(listed(storage)).toBe(true);
      two.open();
      await second;
      expect(listed(storage)).toBe(false);
    });

    it('leaves it again after a late run, a late throw and an exit it was released in', async () => {
      const storage = new ReleasableAsyncLocalStorage<string>();
      storage.run('a', () => {});
      storage.exit(() => storage.release());
      expect(listed(storage)).toBe(false);
      await storage.run('late', async () => { await null; });
      expect(listed(storage)).toBe(false);
      expect(() => storage.run('late', () => { throw new Error('sync'); })).toThrow('sync');
      expect(listed(storage)).toBe(false);
    });
  });
});
