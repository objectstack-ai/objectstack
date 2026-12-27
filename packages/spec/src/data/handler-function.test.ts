// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { HookSchema } from './hook.zod';
import { JobSchema } from '../system/job.zod';
import { ActionSchema, defineAction } from '../ui/action.zod';

const fn = async () => undefined;
const body = { language: 'js', source: 'return;', capabilities: [] };

const SLOTS = {
  hook: (rest: object) => HookSchema.safeParse({ name: 'h', object: 'a', events: ['beforeInsert'], ...rest }),
  job: (rest: object) => JobSchema.safeParse({ name: 'j', schedule: { type: 'interval', intervalMs: 1000 }, ...rest }),
  action: (rest: object) => ActionSchema.safeParse({ name: 'post', label: 'Post', type: 'script', ...rest }),
};
type Slot = keyof typeof SLOTS;
const slots = Object.keys(SLOTS) as Slot[];

const problems = (slot: Slot, rest: object): string[] => {
  const result = SLOTS[slot](rest);
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('`handler` as a function, with `capabilities` beside it', () => {
  it.each(slots)('%s: parses, and keeps the function itself', (slot) => {
    const result = SLOTS[slot]({ handler: fn, capabilities: ['api.read'], timeoutMs: 30_000 });
    expect(result.error?.issues).toBeUndefined();
    expect(result.data).toMatchObject({ capabilities: ['api.read'], timeoutMs: 30_000 });
    // The build finds the file of a function by the function's identity.
    expect((result.data as { handler: unknown }).handler).toBe(fn);
  });

  it('is refused without `capabilities` on an action and a job, which never took a function before', () => {
    expect(problems('action', { handler: fn })).toEqual([expect.stringMatching(/^capabilities: .*add `capabilities`/)]);
    expect(problems('job', { handler: fn })).toEqual([expect.stringMatching(/^capabilities: .*add `capabilities`/)]);
  });

  it.each(slots)('%s: is refused beside `body`', (slot) => {
    expect(problems(slot, { handler: fn, capabilities: [], body })).toEqual([expect.stringMatching(/^handler: `handler` and `body`/)]);
  });

  it.each(slots)('%s: `capabilities` is refused where no function takes it', (slot) => {
    expect(problems(slot, { body, capabilities: ['api.read'] })).toContainEqual(expect.stringMatching(/^capabilities: .*write `body\.capabilities`/));
    expect(problems(slot, { handler: fn, capabilities: ['api.reed'] })).not.toEqual([]);
  });

  it('an action answers a permission of the caller in `capabilities` with `requiredPermissions`', () => {
    const gate = expect.stringMatching(/^capabilities.*Who may run the action is `requiredPermissions`\./);
    for (const rest of [{ handler: fn }, { body }, { target: 'post_order' }, {}]) {
      expect(problems('action', { ...rest, capabilities: ['manage_orders'] }), JSON.stringify(rest)).toContainEqual(gate);
      if (!('handler' in rest)) expect(problems('action', { ...rest, capabilities: ['api.read'] })).toContainEqual(gate);
    }
    // The retired token keeps the answer it has in a `body`.
    expect(problems('action', { handler: fn, capabilities: ['crypto.hash'] })).toEqual(
      problems('hook', { handler: fn, capabilities: ['crypto.hash'] }));
  });

  it.each(slots)('%s: takes a memory limit, in the range and with the refusals of a `body`', (slot) => {
    const result = SLOTS[slot]({ handler: fn, capabilities: [], memoryMb: 256 });
    expect(result.error?.issues).toBeUndefined();
    expect(result.data).toMatchObject({ memoryMb: 256 });
    for (const memoryMb of [257, 0, 1.5, '64']) {
      const inBody = problems(slot, { body: { ...body, memoryMb } }).map((problem) => problem.replace(/^body\./, ''));
      expect(inBody, String(memoryMb)).toHaveLength(1);
      expect(problems(slot, { handler: fn, capabilities: [], memoryMb }), String(memoryMb)).toEqual(inBody);
    }
  });

  it.each(slots)('%s: a memory limit without a function is refused, never dropped', (slot) => {
    expect(problems(slot, { body, memoryMb: 64 })).toEqual([expect.stringMatching(/^memoryMb: .*write `body\.memoryMb`/)]);
    expect(problems(slot, { memoryMb: 64 })).toContainEqual(expect.stringMatching(/^memoryMb: .*or remove `memoryMb`/));
    if (slot !== 'action') {
      expect(problems(slot, { handler: 'registered', memoryMb: 64 })).toEqual([expect.stringMatching(/^memoryMb: .*nothing to limit/)]);
    }
  });

  it('a hook that the build lowers from its text is told what makes the limit count', () => {
    expect(problems('hook', { handler: fn, memoryMb: 64 })).toEqual([expect.stringMatching(/^memoryMb: .*Add `capabilities`/)]);
  });

  it('limits the time of a hook and an action to what a sandboxed body may have, and a job to its own', () => {
    for (const timeoutMs of [0, 1.5, 30_001]) {
      expect(problems('hook', { handler: fn, capabilities: [], timeoutMs })).toContainEqual(expect.stringMatching(/^timeoutMs: /));
      expect(problems('action', { handler: fn, capabilities: [], timeoutMs })).toContainEqual(expect.stringMatching(/^timeoutMs: /));
    }
    expect(problems('job', { handler: fn, capabilities: [], timeoutMs: 600_000 })).toEqual([]);
    expect(problems('action', { body, timeoutMs: 1000 })).toEqual([expect.stringMatching(/^timeoutMs: .*write `body\.timeoutMs`/)]);
  });

  it('cannot grant a hook the sending of mail', () => {
    expect(problems('hook', { handler: fn, capabilities: ['log', 'email.send'] })).toEqual([expect.stringMatching(/^capabilities\.1: .*`email\.send`/)]);
    expect(problems('action', { handler: fn, capabilities: ['email.send'] })).toEqual([]);
  });
});

describe('a hook that parsed before the form existed', () => {
  // On a hook, `capabilities` beside the function is what makes it the new form.
  it.each([
    ['an inline function', { handler: fn }],
    ['a function beside a body, which wins', { handler: fn, body }],
    ['a function with a long time limit', { handler: fn, timeoutMs: 120_000 }],
    ['a registered name', { handler: 'registered' }],
  ])('still parses: %s', (_what, rest) => {
    expect(problems('hook', rest)).toEqual([]);
  });
});

describe('an action', () => {
  it('takes a function in `handler`, not a name', () => {
    expect(problems('action', { handler: 'registered' })).toContainEqual(expect.stringMatching(/^handler: .*use `target`/));
  });

  it('refuses a function where another dispatch would never run it', () => {
    const form = { handler: fn, capabilities: [] };
    expect(problems('action', { ...form, target: 'registered' })).not.toEqual([]);
    expect(problems('action', { ...form, type: 'url', target: '/a' })).not.toEqual([]);
    expect(problems('action', { ...form, type: undefined, operation: 'update', patch: { a: 1 } })).not.toEqual([]);
  });

  it('may declare refusals and texts, whose use only the bundled script can show', () => {
    const refusals = { TOO_MANY: { message: 'Too many.', status: 409 } };
    expect(problems('action', { handler: fn, capabilities: [], refusals })).toEqual([]);
  });

  it('is typed: a handler of any parameters, and no body to write', () => {
    const action = defineAction({
      name: 'post', label: 'Post', type: 'script', handler: async (input: { n: number }) => input.n, capabilities: [],
    });
    expect(action.handler).toBeTypeOf('function');
  });
});
