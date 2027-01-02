// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A failed body's log line says where in the body it failed, and the error the
 * caller is answered from says nothing about it.
 *
 * Every case runs the real runner through the factory that binds a body, with a
 * logger that records its calls. `quickjs-job-worker.test.ts` holds the same for
 * a job on its worker thread.
 */

import { inspect } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { actionBodyRunnerFactory, hookBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

type Kind = 'hook' | 'action' | 'job';
const KINDS: Kind[] = ['hook', 'action', 'job'];
const CAPABILITIES = ['api.read', 'api.write', 'api.transaction'];

const refusal = Object.assign(new Error('the record is locked'), { name: 'RecordLockedError', code: 'RECORD_LOCKED', status: 409 });

/** An engine whose every write is refused; `during` runs first, as a hook of the written object would. */
const engine = (during?: () => Promise<unknown>) => ({
  object: () => ({
    find: async () => [],
    update: async () => {
      await during?.();
      throw refusal;
    },
  }),
});

interface Failure {
  /** The meta of the one log line the body's failure wrote. */
  line: Record<string, any>;
  err: any;
}

function bind(kind: Kind, name: string, source: string, ql: object, lines: Array<Record<string, any>>, extra: object = {}): () => Promise<unknown> {
  configureJobWorkerEntry('in-process');
  const logger = {
    info: (msg: string, meta: any) => lines.push({ ...meta, msg }),
    error: (msg: string, _err: unknown, meta: any) => lines.push({ ...meta, msg }),
  };
  const runner = new QuickJSScriptRunner({ hookTimeoutMs: 5_000 });
  const opts = { ql, appId: 'app', logger };
  const body = { language: 'js', source, capabilities: CAPABILITIES };
  if (kind === 'job') {
    const run = jobBodyRunnerFactory(runner, opts)({ name, body, ...extra })!;
    return () => run({ jobId: name });
  }
  if (kind === 'action') {
    const run = actionBodyRunnerFactory(runner, opts)({ name, object: 'note', type: 'script', body, ...extra })!;
    return () => run({ recordId: 'n1' });
  }
  const run = hookBodyRunnerFactory(runner, opts)({ name, object: 'note', events: ['beforeUpdate'], body, ...extra } as any)!;
  return () => run({ object: 'note', event: 'beforeUpdate', input: { id: 'n1' } });
}

async function failure(kind: Kind, source: string, extra?: object): Promise<Failure> {
  const lines: Array<Record<string, any>> = [];
  const err = await bind(kind, 'b', source, engine(), lines, extra)().then(() => expect.unreachable('the body resolved'), (e: unknown) => e);
  expect(lines).toHaveLength(1);
  return { line: lines[0], err };
}

afterEach(() => {
  configureJobWorkerEntry(undefined);
  vi.unstubAllEnvs();
});

describe.each(KINDS)('the log line of a failed %s body names the place', (kind) => {
  it.each([
    ['a wrong name', 'const qty = 2;\nconst total = qty * prise;\nreturn total;', 'line 2, column 21'],
    ['a wrong name on the first line, where the wrapper stands before it', 'return prise;', 'line 1, column 8'],
    ['a thrown error', "const a = 1;\n\n  throw new Error('no');", 'line 3, column 18'],
    ['a write the platform refuses', "const id = 'n1';\nawait ctx.api.object('note').update({ id });\nreturn 1;", 'line 2, column 36'],
    ['a refused write inside a transaction', "return ctx.api.transaction(async () => {\n  await ctx.api.object('note').update({ id: 'n1' });\n});", 'line 2, column 38'],
    ['a capability the body does not hold', "const a = 1;\nreturn ctx.crypto.randomUUID();", 'line 2, column 29'],
    ['a body that does not compile', 'const a = 1;\nconst b = = 2;', 'line 2, column 11'],
    ['a body that ends too early', 'const a = 1;\nif (a) {', 'line 2, column 9'],
    ['lines that end with CR LF, and text outside ASCII before the place', "const a = 1;\r\nconst b = '😀中'; prise;", 'line 2, column 18'],
    ['a body that ends too early after text outside the basic plane', "const a = 1;\nif ('😀') {", 'line 2, column 12'],
  ])('%s', async (_, source, at) => {
    const { line } = await failure(kind, source);
    expect(line.at).toBe(`${kind} 'b' ${at}`);
  });

  it('a helper: the line in it, then the lines that called it', async () => {
    const { line } = await failure(kind, "const refuse = (m) => {\n  throw new Error(m);\n};\nif (ctx) refuse('no');");
    expect(line.at).toBe(`${kind} 'b' line 2, column 18 (called from line 4, column 16)`);
  });

  it('a value with no stack: no place, and the line is written as before', async () => {
    const { line } = await failure(kind, "throw { code: 'NOPE', message: 'no' };");
    expect(line).not.toHaveProperty('at');
  });

  it('only numbers inside the body are read: what a body writes into a stack or a name is not', async () => {
    const forged = await failure(kind, "const e = new Error('no');\ne.stack = 'at pay (body.js:900:1)\\nSECRET\\nat x (body.js:3:2)';\nthrow e;");
    expect(forged.line.at).toBe(`${kind} 'b' line 2, column 2`);
    const named = await failure(kind, "const o = { ['SECRET (body.js:1:1)']: () => { throw new Error('no'); } };\no['SECRET (body.js:1:1)']();");
    expect(named.line.at).toMatch(/^\w+ 'b' line 1, column \d+ \(called from line 2, column \d+\)$/);
  });

  it('the error carries none of it: message, own keys, JSON and what an inspector prints', async () => {
    const { line, err } = await failure(kind, 'const qty = 2;\nreturn qty * prise;');
    expect(line.at).toContain('line 2');
    expect(err.message).toBe(`${kind} 'b' threw: ReferenceError: 'prise' is not defined`);
    expect(err.innerMessage).toBe("ReferenceError: 'prise' is not defined");
    expect(Object.keys(err).sort()).toEqual(['innerMessage', 'name']);
    expect(JSON.stringify(err) + inspect({ ...err }, { showHidden: true })).not.toMatch(/line 2|body\.js|qty/);
  });

  it('the text of the line is shown in development alone, with a credential in it withheld', async () => {
    const source = "const a = 1;\n  const apiKey = 'sk-live-1'; prise;";
    expect((await failure(kind, source)).line).not.toHaveProperty('sourceLine');
    vi.stubEnv('NODE_ENV', 'production');
    expect((await failure(kind, source)).line).not.toHaveProperty('sourceLine');
    vi.stubEnv('NODE_ENV', 'development');
    const { line } = await failure(kind, source);
    expect(line.sourceLine).toMatch(/^const apiKey = '\*+REDACTED\*+'; prise;$/);
    expect(line.at).toBe(`${kind} 'b' line 2, column 31`);
  });

  it('a body stopped at its time limit has no place, because the engine names the wrong one', async () => {
    const lines: Array<Record<string, any>> = [];
    const source = 'for (;;) {\n}';
    const run = bind(kind, 'b', source, engine(), lines, kind === 'job' ? { timeoutMs: 50 } : { body: { language: 'js', source, timeoutMs: 50 } });
    await expect(run()).rejects.toThrow(/exceeded CPU budget/);
    expect(lines[0]).not.toHaveProperty('at');
  });
});

describe('the place belongs to the body that failed there', () => {
  it('a hook that fails under an action: each line names its own body', async () => {
    const lines: Array<Record<string, any>> = [];
    const hook = bind('hook', 'guard', '\n\n\nprise;', engine(), lines);
    const action = bind('action', 'submit', "const id = 'n1';\nawait ctx.api.object('note').update({ id });", engine(hook), lines);
    await expect(action()).rejects.toThrow();
    expect(lines.map((l) => l.at)).toEqual(["hook 'guard' line 4, column 1", "action 'submit' line 2, column 36"]);
  });

  it("a refusal answered from the body's catalogue keeps the place of the throw", async () => {
    const { line, err } = await failure('hook', "const e = new Error('internal');\ne.code = 'CREDIT_LIMIT';\nthrow e;", {
      refusals: { CREDIT_LIMIT: { message: 'This plan exceeds the credit limit.' } },
    });
    expect(err.innerMessage).toBe('This plan exceeds the credit limit.');
    expect(line).toMatchObject({ code: 'CREDIT_LIMIT', at: "hook 'b' line 1, column 20" });
  });
});
