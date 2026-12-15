// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41380 — reading another environment's `served` state after an
 * install, and waiting for it to settle.
 *
 * The shape read is the control plane's installed-state answer in its SDK
 * spelling (`environments.packages.get`): `served: { state, error }` beside the
 * installation, `{ success, data }` or already unwrapped by the SDK.
 */

import { describe, it, expect } from 'vitest';
import {
  readServedInstallation,
  servedReadingOf,
  waitForServedInstallation,
  type ServedInstallReading,
} from '../waitForServedInstallation';

const answer = (served: unknown) => ({ package: { id: 'x' }, installed: true, served });

describe('servedReadingOf', () => {
  it('reads live and pending, wrapped or bare', () => {
    expect(servedReadingOf(answer({ state: 'live', observedStatus: 'ready', error: null }))).toEqual({ state: 'live' });
    expect(servedReadingOf({ success: true, data: answer({ state: 'pending' }) })).toEqual({ state: 'pending' });
  });

  it('carries a failed build reason, and none when blank', () => {
    expect(servedReadingOf(answer({ state: 'failed', error: 'object crm_x: field y refused' })))
      .toEqual({ state: 'failed', error: 'object crm_x: field y refused' });
    expect(servedReadingOf(answer({ state: 'failed', error: '  ' }))).toEqual({ state: 'failed', error: null });
  });

  it('is unreadable without a `served` it knows (an older control plane, another shape)', () => {
    expect(servedReadingOf(answer(undefined))).toEqual({ state: 'unreadable' });
    expect(servedReadingOf(answer(null))).toEqual({ state: 'unreadable' });
    expect(servedReadingOf(answer({ state: 'building' }))).toEqual({ state: 'unreadable' });
    expect(servedReadingOf(null)).toEqual({ state: 'unreadable' });
  });
});

describe('readServedInstallation', () => {
  const clientAnswering = (get: () => Promise<unknown>) => ({ environments: { packages: { get } } });

  it('asks the SDK for the environment and the manifest id', async () => {
    const asked: string[][] = [];
    const client = { environments: { packages: { get: async (env: string, pkg: string) => { asked.push([env, pkg]); return answer({ state: 'live' }); } } } };
    expect(await readServedInstallation(client, 'env_2', 'com.acme.crm')).toEqual({ state: 'live' });
    expect(asked).toEqual([['env_2', 'com.acme.crm']]);
  });

  it('a 4xx refusal is unreadable; anything else throws for the wait to retry', async () => {
    const refusal = Object.assign(new Error('not installed'), { httpStatus: 404 });
    expect(await readServedInstallation(clientAnswering(async () => { throw refusal; }), 'e', 'p')).toEqual({ state: 'unreadable' });
    const outage = Object.assign(new Error('bad gateway'), { httpStatus: 502 });
    await expect(readServedInstallation(clientAnswering(async () => { throw outage; }), 'e', 'p')).rejects.toBe(outage);
    await expect(readServedInstallation(clientAnswering(async () => { throw new TypeError('Failed to fetch'); }), 'e', 'p')).rejects.toThrow('Failed to fetch');
  });
});

describe('waitForServedInstallation', () => {
  /** A clock that moves only when the wait sleeps. */
  function harness(readings: Array<ServedInstallReading | Error>) {
    let clock = 0;
    const sleeps: number[] = [];
    let reads = 0;
    return {
      reads: () => reads,
      sleeps,
      options: {
        read: async () => {
          const next = readings[Math.min(reads++, readings.length - 1)];
          if (next instanceof Error) throw next;
          return next;
        },
        intervalMs: 5,
        capMs: 20,
        now: () => clock,
        sleep: async (ms: number) => { sleeps.push(ms); clock += ms; },
      },
    };
  }

  it('settles on live after pending reads, with the first read at once', async () => {
    const h = harness([{ state: 'pending' }, { state: 'pending' }, { state: 'live' }]);
    expect(await waitForServedInstallation(h.options)).toEqual({ state: 'live' });
    expect(h.reads()).toBe(3);
    expect(h.sleeps).toEqual([5, 5]);
  });

  it('settles on failed with its reason', async () => {
    const h = harness([{ state: 'pending' }, { state: 'failed', error: 'boom' }]);
    expect(await waitForServedInstallation(h.options)).toEqual({ state: 'failed', error: 'boom' });
  });

  it('goes on past a read that failed to arrive', async () => {
    const h = harness([new Error('network'), { state: 'live' }]);
    expect(await waitForServedInstallation(h.options)).toEqual({ state: 'live' });
  });

  it('stops at once on an unreadable answer', async () => {
    const h = harness([{ state: 'unreadable' }]);
    expect(await waitForServedInstallation(h.options)).toEqual({ state: 'unreadable' });
    expect(h.reads()).toBe(1);
    expect(h.sleeps).toEqual([]);
  });

  it('reports pending when the bound expires', async () => {
    const h = harness([{ state: 'pending' }]);
    expect(await waitForServedInstallation(h.options)).toEqual({ state: 'pending' });
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(20);
  });

  it('sends no read after its signal aborts', async () => {
    const h = harness([{ state: 'pending' }]);
    const controller = new AbortController();
    const wait = waitForServedInstallation({
      ...h.options,
      sleep: async (ms: number) => { h.sleeps.push(ms); controller.abort(); },
      signal: controller.signal,
    });
    expect(await wait).toEqual({ state: 'pending' });
    expect(h.reads()).toBe(1);
  });
});
