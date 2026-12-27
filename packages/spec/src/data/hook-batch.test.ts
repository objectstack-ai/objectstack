import { describe, it, expect } from 'vitest';
import { HookSchema } from './hook.zod';
import { batchHookAbsentMembersReadIn, batchHookMemberRefused } from './hook-refusal-codes';

// #46004: `batch: true` runs a hook once for all records of one insert.

const base = { name: 'line_price', object: 'quote_line', events: ['beforeInsert' as const], batch: true };
const js = (source: string) => ({ language: 'js' as const, source });
const issues = (hook: Record<string, unknown>) =>
  (HookSchema.safeParse({ body: js('for (const r of ctx.records) r.input.n = 1;'), ...base, ...hook }).error?.issues ?? [])
    .map(({ path, message }) => [path.join('.'), message] as const);

describe('Hook.batch', () => {
  it('is kept on an insert hook, with a body or a handler, and absent means the hook is as before', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ events: ['beforeInsert', 'afterInsert'], condition: 'record.n > 1', runAs: 'system', priority: 5, timeoutMs: 100, onError: 'abort' })).toEqual([]);
    expect(issues({ body: undefined, handler: (ctx: any) => { ctx.records[0].input.n = 1; } })).toEqual([]);
    expect(HookSchema.parse({ ...base, batch: undefined, body: js('ctx.input.n = 1;') }).batch).toBeUndefined();
  });

  it.each([
    ['another event', { events: ['beforeInsert', 'beforeUpdate'] }, 'events.1'],
    ['async', { async: true, events: ['afterInsert'] }, 'async'],
    ['a retry policy', { retryPolicy: { maxRetries: 1 } }, 'retryPolicy'],
    ["onError: 'log'", { onError: 'log' }, 'onError'],
    ['an expression body', { body: { language: 'expression', source: '1' } }, 'body'],
  ])('is refused with %s, at the key', (_what, hook, path) => {
    const found = issues(hook);
    expect(found.map(([at]) => at)).toEqual([path]);
    expect(found[0]![1]).toContain('`batch: true`');
    expect(HookSchema.safeParse({ body: js('return;'), ...base, ...hook, batch: false }).success).toBe(true);
  });

  it('refuses code that names a member of `ctx` it does not have, in a body and in a handler', () => {
    expect(issues({ body: js('ctx.input.n = 1;') })).toEqual([['body.source', batchHookMemberRefused('input')]]);
    expect(issues({ body: undefined, handler: (ctx: any) => ctx.result })).toEqual([['handler', batchHookMemberRefused('result')]]);
    expect(batchHookMemberRefused('input')).toContain('`ctx.records`');
  });

  it('reads each spelling of the member, and nothing else', () => {
    const read = batchHookAbsentMembersReadIn;
    expect(read("ctx?.input; ctx['result']; ctx . dispatch; const { previous: p, api } = ctx; ctx.title(); ctx.notice('x');"))
      .toEqual(['input', 'result', 'previous', 'dispatch', 'title', 'notice']);
    expect(read("record.input; ctx.records[0].input; myctx.input; ctx.inputs; // ctx.input\n 'see ctx.input'; const { input } = ctx.records[0];")).toEqual([]);
  });
});
