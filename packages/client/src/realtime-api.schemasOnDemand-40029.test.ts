/**
 * #40029 — the realtime event schemas load on demand, and the poll HOLDS the
 * buffered events until they have: nothing is delivered unparsed and nothing
 * is dropped while they load. A failed load is logged and asked for again on
 * the next tick.
 *
 * `@objectstack/spec/api` is mocked with a gate this file opens: the first
 * load attempt fails, the second waits until the test releases it. The other
 * realtime test files load the schemas up front, so this is the one file where
 * the hold runs. Its cases run in file order: the module keeps one load per
 * process.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { RealtimeEventPayload } from '@objectstack/spec/contracts';

const gate = vi.hoisted(() => {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { attempts: 0, released, release };
});

vi.mock('@objectstack/spec/api', async (importOriginal) => {
  gate.attempts += 1;
  if (gate.attempts === 1) throw new Error('FIXTURE: the schema chunk did not load');
  await gate.released;
  return importOriginal();
});

import { RealtimeAPI } from './realtime-api';

const EVENT = {
  id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
  type: 'data.record.updated',
  object: 'project_task',
  recordId: 'task_1',
  changes: { status: 'done' },
  after: { id: 'task_1', status: 'done' },
  userId: 'usr_123',
  timestamp: '2026-08-02T12:00:00.000Z',
} as const;

const envelope: RealtimeEventPayload = {
  type: 'data.record.updated',
  object: 'project_task',
  payload: { ...EVENT },
  timestamp: EVENT.timestamp,
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RealtimeAPI — the event schemas load on demand (#40029)', () => {
  it('holds buffered events through a failed load and a pending one, then delivers each, parsed, once', async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const api = new RealtimeAPI('http://localhost:3000');
    const seen: unknown[] = [];
    api.subscribeData('project_task', (event) => seen.push(event));
    api._bufferEvent(envelope);

    // The first load fails: it is logged, and the tick delivers nothing.
    await vi.advanceTimersByTimeAsync(2000);
    expect(gate.attempts).toBeGreaterThanOrEqual(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('could not load the event schemas'),
      expect.any(Error),
    );
    expect(seen).toEqual([]);

    // The next tick asks again; while that load is pending, still nothing.
    await vi.advanceTimersByTimeAsync(2000);
    expect(gate.attempts).toBe(2);
    expect(seen).toEqual([]);

    // Once it loads, the held event is delivered, parsed, exactly once.
    gate.release();
    await api._eventSchemasLoaded();
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveLength(1);
    expect((seen[0] as typeof EVENT).recordId).toBe('task_1');
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveLength(1);

    api.disconnect();
  });
});
