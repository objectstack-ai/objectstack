// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46713] An action whose own code crashed, at every door that runs one, on a
// booted stack: REST `POST /actions`, a declared `api` action that forwards to
// it, MCP `run_action`, and `dispatchAction`, by which the app runs an action a
// person approved. Each answered a bare `500 Internal server error`. It now
// says that the action's own code failed, whether anything was saved and what to
// check instead of sending the call again, and never a word of the crash.
//
// It says so only of the action the call named. An action that a handler, a hook
// or a flow runs in turn cannot speak for what ran it, which may have stored a
// row before: "nothing was saved" is said by none of those answers.
//
// Every crashing body here fails on a text with MARKER in it, and the whole
// answer is searched for that text. The controls answer as they did before.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { dispatchAction } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const OBJECT = 'crash_note';
const HOOKED = 'crash_hooked';
/** A write to it sets off an in-process hook that runs the action its `name` names. */
const RELAY = 'crash_relay';
/** Holds an action of the same name as one of the first object. */
const TWIN = 'crash_twin';
const MARKER = 'MARKER7741';
const SYS = { isSystem: true } as const;

const CRASH = `const o = {}; return o.${MARKER}.name;`;
const INSERT = `await ctx.api.object('${OBJECT}').insert({ name: 'written' });`;
const SCRIPTS: Record<string, { source: string; timeoutMs?: number }> = {
  // The form the card names: `ctx.api.findOne` is no function, `ctx.api.object(…).findOne` is.
  crash_no_method: { source: `return await ctx.api.findOne('${OBJECT}', { where: { id: '${MARKER}' } });` },
  crash_undefined: { source: CRASH },
  crash_declared: { source: `throw Object.assign(new TypeError('${MARKER}'), { code: 'RECORD_LOCKED', status: 409, userMessage: '${MARKER}' });` },
  crash_rolled_back: { source: `return await ctx.api.transaction(async () => { ${INSERT} ${CRASH} });` },
  crash_not_waited: { source: `ctx.api.object('${OBJECT}').insert({ name: 'written' }); ${CRASH}` },
  crash_needs_record: { source: `return ctx.record.name.length;` },
  crash_after_write: { source: `${INSERT} ${CRASH}` },
  crash_after_commit: { source: `await ctx.api.transaction(async () => { ${INSERT} }); ${CRASH}` },
  // Controls.
  says_no: { source: `throw new Error('Contact has no phone');` },
  refuses: { source: `throw Object.assign(new Error('The note is locked.'), { code: 'RECORD_LOCKED', status: 409 });` },
  runs_long: { source: 'while (true) {}', timeoutMs: 100 },
  meets_crashed_hook: { source: `return await ctx.api.object('${HOOKED}').insert({ name: 'x' });` },
  // An action body inside another action's run: a body reaches one by a hook its write sets off.
  body_then_crash: { source: `${INSERT} return await ctx.api.object('${RELAY}').insert({ name: 'crash_undefined' });` },
  body_then_long: { source: `${INSERT} return await ctx.api.object('${RELAY}').insert({ name: 'runs_long' });` },
  runs_itself: { source: `if (input.again) { ${CRASH} } ${INSERT} return await ctx.api.object('${RELAY}').insert({ name: 'runs_itself' });` },
};
type Handler = (ctx: any, ql: any) => unknown;
const writes = (ctx: any) => ctx.api.object(OBJECT).insert({ name: 'outer' });
const HANDLERS: Record<string, Handler> = {
  handler_crash: () => { throw new TypeError(MARKER); },
  handler_store: () => { throw Object.assign(new Error(`SQLITE_BUSY: database is locked ${MARKER}`), { code: 'SQLITE_BUSY' }); },
  // Each stores a row and then runs an action whose body crashes or runs out of time.
  outer_then_crash: async (ctx) => { await writes(ctx); return ctx.api.object(OBJECT).execute('crash_undefined', {}); },
  outer_then_long: async (ctx) => { await writes(ctx); return ctx.api.object(OBJECT).execute('runs_long', {}); },
  outer_hook_crash: async (ctx) => { await writes(ctx); return ctx.api.object(RELAY).insert({ name: 'crash_undefined' }); },
  outer_hook_long: async (ctx) => { await writes(ctx); return ctx.api.object(RELAY).insert({ name: 'runs_long' }); },
  outer_same_name: async (ctx) => { await writes(ctx); return ctx.api.object(TWIN).execute('outer_same_name', {}); },
  outer_same_context: async (ctx, ql) => { await writes(ctx); return ql.executeAction(OBJECT, 'crash_undefined', ctx); },
  outer_at_once: (ctx, ql) => { void writes(ctx); return ql.executeAction(OBJECT, 'crash_undefined', ctx); },
};

const action = (name: string, rest: object) => ({
  name, label: `Do ${name}`, objectName: OBJECT, locations: ['list'],
  ai: { exposed: true, description: `Runs ${name} on the notes, to read what the call answers.` }, ...rest,
});
const note = (name: string) => ObjectSchema.create({
  name, label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }) },
} as never);

const fixture = defineStack({
  manifest: { id: 'com.dogfood.crash', namespace: 'crash', version: '0.0.0', type: 'app', name: 'Crash', description: 'Actions whose own code crashes.' },
  requires: ['automation'],
  objects: [note(OBJECT), note(HOOKED), note(RELAY), note(TWIN)],
  actions: [
    ...Object.entries(SCRIPTS).map(([name, { source, timeoutMs }]) => action(name, {
      type: 'script',
      body: { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'], ...(timeoutMs ? { timeoutMs } : {}) },
    })),
    ...Object.keys(HANDLERS).map((name) => action(name, { type: 'script', target: name })),
    { ...action('outer_same_name', { type: 'script', body: { language: 'js', source: CRASH, capabilities: [] } }), objectName: TWIN },
    action('runs_flow', { type: 'flow', target: 'crash_flow' }),
    action('crash_forwarded', { type: 'api', method: 'POST', target: `/api/v1/actions/${OBJECT}/crash_undefined` }),
  ],
  flows: [{
    name: 'crash_flow', label: 'Crash flow', type: 'autolaunched', runAs: 'user',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'write', type: 'create_record', label: 'Write', config: { objectName: OBJECT, fields: { name: 'written' } } },
      { id: 'relay', type: 'create_record', label: 'Relay', config: { objectName: RELAY, fields: { name: 'crash_undefined' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'relay' }, { id: 'e3', source: 'relay', target: 'end' }],
  }],
  hooks: [
    { name: 'crash_hook', object: HOOKED, events: ['beforeInsert'], body: { language: 'js', source: `const o = {}; o.${MARKER}.x;` } },
    { name: 'crash_relay_hook', object: RELAY, events: ['beforeInsert'], handler: async (ctx: any) => { await ctx.api.object(OBJECT).execute(ctx.input.name, { params: { again: true } }); } },
  ],
} as never);

/** What an answer says, the same three things at every door. */
interface Answer { status: number; code: string; message: string; userMessage?: string; text: string }

describe('[#46713] an action whose own code crashed', () => {
  let stack: VerifyStack;
  let ql: any;
  let token = '';
  let userId = '';

  beforeAll(async () => {
    stack = await bootStack(fixture as never, { extraPlugins: [new MCPServerPlugin()] } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    token = await stack.signIn();
    userId = (await ql.findOne('sys_user', { orderBy: [{ field: 'created_at', order: 'desc' }], context: SYS })).id;
    for (const [name, handler] of Object.entries(HANDLERS)) ql.registerAction(OBJECT, name, async (ctx: any) => handler(ctx, ql));
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  const headers = { 'Content-Type': 'application/json', 'Accept-Language': 'zh-CN' };
  const DOORS: Record<string, (name: string) => Promise<Answer>> = {
    'REST /actions': async (name) => {
      const res = await stack.api(`/actions/${OBJECT}/${name}`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${token}` }, body: '{}' });
      const text = await res.text();
      return { status: res.status, ...JSON.parse(text).error, text };
    },
    'MCP run_action': async (name) => {
      const res = await stack.api('/mcp', {
        method: 'POST',
        headers: { ...headers, Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_action', arguments: { actionName: name, objectName: OBJECT } } }),
      });
      const text = await res.text();
      const { result } = JSON.parse(text) as { result: { isError?: boolean; content: Array<{ text: string }> } };
      expect(result.isError, text).toBe(true);
      return { ...JSON.parse(result.content[0].text).error, text };
    },
    'an action approved in the app': async (name) => {
      const out: any = await dispatchAction(stack.kernel as never, { executionContext: { userId } as never, objectName: OBJECT, actionName: name, confirm: true } as never);
      return { status: out.status, ...out.body.error, text: JSON.stringify(out) };
    },
  };
  const doors = Object.keys(DOORS);
  const rows = async (): Promise<number> => (await ql.find(OBJECT, { context: SYS })).length;

  /** The answer of one call, the rows it left, and what the server logged. */
  async function call(door: string, name: string) {
    const lines: string[] = [];
    const spies = (['error', 'warn', 'log'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      lines.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(' '));
    }));
    // The kernel's logger writes to the streams, not to the console.
    const streams = [process.stdout, process.stderr].map((out) => vi.spyOn(out, 'write').mockImplementation(((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    }) as never));
    try {
      const before = await rows();
      const { text, ...answer } = await DOORS[door](name);
      return { answer, text, before, stored: (await rows()) - before, log: lines.join('\n') };
    } finally {
      for (const spy of [...spies, ...streams]) spy.mockRestore();
    }
  }

  const sentence = (name: string, saved: boolean) =>
    `Action '${name}' did not finish: an error in its own code stopped it. `
    + (saved ? 'What it wrote before the error may be stored, so look at the record. ' : 'Nothing it wrote was saved. ')
    + 'Do not send the same call again. Check the record and the parameters it gave: the action may need one that was missing or empty. '
    + 'If nothing is missing, the action itself needs a fix. The error is in the server log.';

  describe.each(doors)('%s', (door) => {
    it.each([
      ['crash_no_method', 0],
      ['crash_undefined', 0],
      ['crash_declared', 0],
      ['crash_rolled_back', 0],
      ['crash_needs_record', 0],
      ['crash_after_write', 1],
      ['crash_not_waited', 1],
      ['crash_after_commit', 1],
    ] as const)('%s: 500, whose fault, what was saved, what helps; %i row(s) stored', async (name, stored) => {
      const got = await call(door, name);
      // A write the body did not wait for may land after the answer.
      await vi.waitFor(async () => expect((await rows()) - got.before).toBe(stored));
      expect(got.answer).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', message: sentence(name, stored > 0) });
      // The person's sentence names the action by its label, in the language of
      // the request where the door has one.
      expect(got.answer.userMessage).toContain(`Do ${name}`);
      if (door === 'REST /actions') {
        expect(got.answer.userMessage).toContain(stored > 0 ? '部分内容可能已经保存' : '没有保存任何内容');
      }
      // The whole answer holds none of the crash, and the log holds it all.
      expect(got.text).not.toMatch(/MARKER7741|TypeError|not a function|threw:|\.[cm]?[jt]s\b|line \d/);
      expect(got.log).toContain(`action '${name}' threw: TypeError`);
    });

    // The app's door forwards with the credentials of the request that approved
    // it, and this suite calls it with none: the case is the other two doors'.
    if (door !== 'an action approved in the app') it('a declared api action that forwards to it relays the same sentence', async () => {
      const got = await call(door, 'crash_forwarded');
      expect(got.answer).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', message: sentence('crash_undefined', false) });
      expect(got.text).not.toMatch(/MARKER7741|TypeError/);
    });

    // The row is stored by what ran the crashing action, or by the action the
    // call named, whose write set the hook off.
    it.each([
      ['outer_then_crash', 'a handler that runs it'],
      ['outer_hook_crash', 'a hook set off by a handler that wrote before'],
      ['outer_same_name', 'a handler that runs the action of its own name on another object'],
      ['outer_same_context', 'a handler that hands its own context on'],
      ['outer_at_once', 'a handler that waits for nothing before it runs it'],
      ['body_then_crash', 'a hook set off by an action body that wrote before'],
      ['runs_itself', 'a hook that runs the very action the call named again'],
    ])('%s: %s; one row is stored, and the answer says what it said before', async (name) => {
      const got = await call(door, name);
      expect(got.stored).toBe(1);
      expect(got.answer).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' });
      expect(got.answer.userMessage).toBeUndefined();
      expect(got.text).not.toMatch(/MARKER7741|TypeError|did not finish|crash_undefined/);
      expect(got.log).toContain('threw: TypeError');
    });

    it.each(['outer_then_long', 'outer_hook_long', 'body_then_long'])('%s: an action that ran out of time there does not say that nothing was saved', async (name) => {
      const got = await call(door, name);
      expect(got.stored).toBe(1);
      expect(got.answer).toMatchObject({ status: 500, code: 'ACTION_OUTCOME_UNKNOWN', message: expect.stringContaining('What it wrote may be stored.') });
      expect(got.text).not.toMatch(/Nothing|没有保存/);
    });

    it('a flow that stored a row and set such a hook off answers as a failed flow', async () => {
      const got = await call(door, 'runs_flow');
      expect(got.answer).toMatchObject({ status: 400, code: 'FLOW_FAILED', message: 'Internal server error' });
      expect(got.stored).toBe(1);
      expect(got.text).not.toMatch(/did not finish|Nothing it wrote|Nothing was saved|没有保存/);
    });

    it('calls at the same time: each is told what is true of its own', async () => {
      const [own, inner, stored] = await Promise.all(['crash_undefined', 'outer_then_crash', 'crash_after_write'].map((name) => DOORS[door](name)));
      expect(own.message).toBe(sentence('crash_undefined', false));
      expect(inner.message).toBe('Internal server error');
      expect(stored.message).toBe(sentence('crash_after_write', true));
    });

    it.each([
      ['says_no', { status: 400, code: 'HOOK_ABORTED', message: 'Contact has no phone' }],
      ['refuses', { status: 409, code: 'RECORD_LOCKED', message: 'The note is locked.' }],
      ['runs_long', { status: 500, code: 'ACTION_TIMED_OUT' }],
      ['handler_store', { status: 500, code: 'DATABASE_ERROR', message: 'Internal data error' }],
      // A crash that is not the action's own code: the door blames nobody.
      ['handler_crash', { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' }],
      ['meets_crashed_hook', { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' }],
    ])('control: %s answers as before', async (name, expected) => {
      const got = await call(door, name);
      expect(got.answer).toMatchObject(expected);
      expect(String(got.answer.message)).not.toContain('did not finish');
      expect(got.text).not.toContain(MARKER);
    });
  });
});
