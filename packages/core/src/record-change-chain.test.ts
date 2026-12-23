// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECORD_CHANGE_CHAIN_WINDOW_MS,
  adoptRecordChangeChain,
  currentRecordChangeChain,
  deepestRecordChangeChain,
  readRecordChangeChain,
  runInRecordChangeChain,
  type RecordChangeChain,
} from './record-change-chain.js';

const link = (depth: number, at = Date.now()): RecordChangeChain => ({ depth, flows: [`flow_${depth}`], at });

afterEach(() => { vi.useRealTimers(); vi.resetModules(); });

describe('record-change chain', () => {
  it('is the current one inside its scope, across awaits, and nowhere else', async () => {
    const chain = link(2);
    expect(currentRecordChangeChain()).toBeUndefined();
    await runInRecordChangeChain(chain, async () => {
      await Promise.resolve();
      expect(currentRecordChangeChain()).toEqual(chain);
      runInRecordChangeChain(undefined, () => expect(currentRecordChangeChain()).toBeUndefined());
    });
    expect(currentRecordChangeChain()).toBeUndefined();
  });

  it('is seen through another copy of the module', async () => {
    vi.resetModules();
    const copy = await import('./record-change-chain.js');
    expect(copy.runInRecordChangeChain).not.toBe(runInRecordChangeChain);
    copy.runInRecordChangeChain(link(3), () => expect(currentRecordChangeChain()?.depth).toBe(3));
  });

  it('stops counting when its newest link reaches the window, also inside an open scope', () => {
    vi.useFakeTimers();
    runInRecordChangeChain(link(2), () => {
      vi.advanceTimersByTime(RECORD_CHANGE_CHAIN_WINDOW_MS - 1);
      expect(currentRecordChangeChain()?.depth).toBe(2);
      vi.advanceTimersByTime(1);
      expect(currentRecordChangeChain()).toBeUndefined();
    });
  });

  it('deepest: skips absent and aged chains', () => {
    const aged = link(9, Date.now() - RECORD_CHANGE_CHAIN_WINDOW_MS);
    expect(deepestRecordChangeChain([undefined, link(2), aged, link(4), link(3)])?.depth).toBe(4);
    expect(deepestRecordChangeChain([undefined, aged])).toBeUndefined();
  });

  it('adopt: keeps the deeper chain, and does nothing outside a scope', () => {
    runInRecordChangeChain(link(3), () => {
      adoptRecordChangeChain(link(2));
      expect(currentRecordChangeChain()?.depth).toBe(3);
      adoptRecordChangeChain(link(5));
      expect(currentRecordChangeChain()?.depth).toBe(5);
    });
    adoptRecordChangeChain(link(5));
    expect(currentRecordChangeChain()).toBeUndefined();
  });

  it('reads a stored chain from an object or its JSON text, and nothing from any other value', () => {
    const chain = link(2);
    expect(readRecordChangeChain({ ...chain, extra: 1 })).toEqual(chain);
    expect(readRecordChangeChain(JSON.stringify(chain))).toEqual(chain);
    for (const other of [undefined, null, '', 'x', 'null', 7, [], {}, { ...chain, depth: '2' }, { ...chain, flows: 'a' }]) {
      expect(readRecordChangeChain(other)).toBeUndefined();
    }
  });

  it('reads a stored depth that is not a whole number of at least 1 as no chain', () => {
    for (const depth of [0, -5, 2.5, null, Number.MAX_VALUE * 2]) {
      expect(readRecordChangeChain({ ...link(2), depth })).toBeUndefined();
    }
  });
});
