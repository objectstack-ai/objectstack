// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os explain object` prints the object's `color` in its property table: the
 * nine palette names spec declares, and the default an object without a
 * colour is drawn in (gray).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { OBJECT_COLORS } from '@objectstack/spec/data';
import Explain, { SCHEMAS } from '../src/commands/explain';

/** Everything written to stdout while `fn` runs, ANSI-free. */
async function captureStdout(fn: () => unknown | Promise<unknown>): Promise<string> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    const done = rest.find((a) => typeof a === 'function') as ((e?: Error | null) => void) | undefined;
    done?.(null);
    return true;
  }) as typeof process.stdout.write);
  const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    chunks.push(`${args.map(String).join(' ')}\n`);
  });
  try {
    await fn();
  } finally {
    spy.mockRestore();
    log.mockRestore();
  }
  // eslint-disable-next-line no-control-regex
  return chunks.join('').replace(/\u001b\[[0-9;]*m/g, '');
}

afterEach(() => vi.restoreAllMocks());

describe('os explain object: the color row', () => {
  it('the object table carries one color row typed by the spec palette, naming gray as the default', () => {
    const rows = SCHEMAS.object.optional.filter((p) => p.name === 'color');
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe(OBJECT_COLORS.map((c) => `'${c}'`).join(' | '));
    expect(OBJECT_COLORS).toContain('gray');
    expect(rows[0].description).toMatch(/Omitted, the object is drawn in the default, gray$/);
  });

  it('the printed table shows the row', async () => {
    const out = await captureStdout(() => Explain.run(['object']));
    const line = out.split('\n').find((l) => /^\s+color\b/.test(l));
    expect(line, out).toBeDefined();
    for (const name of OBJECT_COLORS) expect(line).toContain(`'${name}'`);
  });
});
