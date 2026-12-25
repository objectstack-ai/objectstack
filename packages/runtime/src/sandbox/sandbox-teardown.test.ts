// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a body did and answered stands, whatever the end of its sandbox does.
 *
 * Once a body has built well over 100,000 objects after an `await`, the engine
 * refuses to free its own runtime: it aborts on an assertion. The runner used to
 * free it in the `finally` of a run, so that abort took the place of the body's
 * answer, or of its own error, after the body had done all of its work.
 *
 * `job` runs on this thread here: a source tree has no built worker entry.
 */

import { describe, it, expect } from 'vitest';
import { QuickJSScriptRunner, SandboxError } from './quickjs-runner.js';
import type { ScriptContext, ScriptOrigin } from './script-runner.js';

const OBJECTS = 150_000;
const KEEP = `const kept = []; for (let i = 0; i < ${OBJECTS}; i++) kept.push({ i });`;

function run(kind: ScriptOrigin['kind'], source: string, timeoutMs = 20_000) {
  const rows: string[] = [];
  const api = { object: () => ({ insert: async (row: { name: string }) => { rows.push(row.name); return { id: row.name }; } }) };
  const outcome = new QuickJSScriptRunner().runScript(
    { language: 'js', source, capabilities: ['api.write'] },
    { input: {}, api } as ScriptContext,
    { origin: { kind, name: 'gc_note' }, timeoutMs },
  );
  return { rows, outcome };
}

describe.each(['job', 'hook', 'action'] as const)('%s body that keeps many objects', (kind) => {
  it('gives its answer', async () => {
    const { rows, outcome } = run(kind, `
      await ctx.api.object('gc_note').insert({ name: 'before' });
      ${KEEP}
      await ctx.api.object('gc_note').insert({ name: 'after' });
      return kept.length;`);

    expect((await outcome).value).toBe(OBJECTS);
    expect(rows).toEqual(['before', 'after']);
  });

  it('is reported with its own error when it throws', async () => {
    const { outcome } = run(kind, `await null; ${KEEP} throw new Error('no stock for ' + kept.length);`);

    const err = await outcome.then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxError);
    expect((err as SandboxError).message).toBe(`${kind} 'gc_note' threw: Error: no stock for ${OBJECTS}`);
  });

  it('is reported as over its budget when it runs over it', async () => {
    const { outcome } = run(kind, `await null; ${KEEP} for (;;) kept.length;`, 500);

    await expect(outcome).rejects.toThrow(`${kind} 'gc_note' exceeded CPU budget of 500ms`);
  });
});
