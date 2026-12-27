// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { traceContext, type HandlerSlot } from './trace-context-capabilities.js';

/** Helpers as a shared file has them: each takes the context, or a part of it, under a name of its own. */
const HELPERS = `
  const note = (c, m) => { c.log.info(m); };
  const id = (c) => c.crypto.randomUUID();
  const mail = (context) => context.email.send({});
  function repo(c, name) { return c.api.object(name); }
  function timeline({ activity }, row) { activity.append({ row }); }
  const inTx = (c, fn) => c.api.transaction(fn);
  const pick = (rows) => rows.find((r) => r.a);
  class Repo { constructor(c) { this.c = c; } add(r) { return this.c.api.object('a').insert(r); } }
`;

function capabilities(code: string, slot: HandlerSlot = 'hook'): string[] {
  const parameters = slot === 'action' ? 'input, ctx' : 'ctx';
  const text = `(async (${parameters}) => {${HELPERS}\nasync function run(ctx) {${code}\n}\nreturn await run(ctx);\n})`;
  return traceContext(text, slot).capabilities.map((use) => use.name).sort();
}

describe('the capabilities a script uses', () => {
  it.each([
    ['a logger passed on', "note(ctx, 'x');", ['log']],
    ['an id', 'return id(ctx);', ['crypto.uuid']],
    ['mail', 'await mail(ctx);', ['email.send']],
    ['a handle returned by a helper', "await repo(ctx, 'a').insert({}); return repo(ctx, 'a').count();", ['api.read', 'api.write']],
    ['a destructured parameter', "timeline(ctx, '1');", ['activity.append']],
    ['a callback run in a transaction', "await inTx(ctx, async () => { await repo(ctx, 'a').update({}); });", ['api.transaction', 'api.write']],
    ['a handle in a variable', "const r = ctx.api.object('a'); const { api } = ctx; await r.find({}); await api.object('b').delete({});", ['api.read', 'api.write']],
  ])('%s', (_what, code, expected) => {
    expect(capabilities(code, 'action')).toEqual(expected);
  });

  it('are not the methods of arrays, maps and the script\'s own objects', () => {
    expect(capabilities("const m = new Map(); m.delete('x'); const log = { info() {} }; log.info(); return pick([{ a: 1 }]);")).toEqual([]);
  });

  // Known limits: the sandbox refuses these when the script runs, by the declared list.
  it.each([
    ['a context kept in a field of a class', 'await new Repo(ctx).add({});'],
    ['a method name that is computed', "const verb = 'insert'; await ctx.api.object('a')[verb]({});"],
  ])('are not seen through %s', (_what, code) => {
    expect(capabilities(code)).toEqual([]);
  });
});
