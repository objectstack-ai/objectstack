// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { FlowScriptCall } from '@objectstack/spec/contracts';
import { describe, expect, it, vi } from 'vitest';

import { flowScriptRunnerFactory } from './flow-script-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) as any;
const callOf = (source: string, over: Partial<FlowScriptCall> & { capabilities?: string[]; timeoutMs?: number } = {}): FlowScriptCall => {
  const { capabilities = [], timeoutMs, ...call } = over;
  return {
    flow: 'count_days', nodeId: 'compute', input: {}, timezone: 'Asia/Shanghai',
    body: { language: 'js', source, capabilities, ...(timeoutMs ? { timeoutMs } : {}) } as FlowScriptCall['body'],
    ...call,
  };
};
const runnerWith = (log = logger()) =>
  flowScriptRunnerFactory(new QuickJSScriptRunner(), { ql: {}, logger: log, appId: 'test' }, { runsAuthoredScripts: true });

describe('the script of a flow step in the sandbox (#47329)', () => {
  it('reads `ctx.input` and answers a value of any JSON type', async () => {
    const runner = runnerWith();
    await expect(runner.run(callOf('return ctx.input.rows.filter((r) => r.days > 1).length;', { input: { rows: [{ days: 1 }, { days: 2 }] } })))
      .resolves.toBe(1);
    await expect(runner.run(callOf('return { ok: true, list: [1, "a", null] };'))).resolves.toEqual({ ok: true, list: [1, 'a', null] });
    await expect(runner.run(callOf('return ctx.timezone;'))).resolves.toBe('Asia/Shanghai');
  });

  it('logs and makes ids where granted', async () => {
    const log = logger();
    const id = await runnerWith(log).run(callOf('ctx.log.info("counted", { n: 1 }); return ctx.crypto.randomUUID();', { capabilities: ['log', 'crypto.uuid'] }));
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(log.info).toHaveBeenCalledWith("[flow 'count_days/compute'] counted", { n: 1 });
  });

  it('rejects with the sentence the script threw, and logs the place', async () => {
    const log = logger();
    await expect(runnerWith(log).run(callOf('const a = 1;\nthrow new Error("no days");'))).rejects.toMatchObject({ innerMessage: 'no days' });
    expect(log.error).toHaveBeenCalledWith('[BodyRunner] sandboxed flow script threw', expect.anything(),
      expect.objectContaining({ flow: 'count_days', node: 'compute', at: expect.stringContaining('line 2') }));
  });

  it('reaches no data, even with a stored grant, and names the flow step to use', async () => {
    const find = 'return await ctx.api.object("leave").find({});';
    await expect(runnerWith().run(callOf(find))).rejects.toThrow(/Read the record with a `get_record` step/);
    await expect(runnerWith().run(callOf(find, { capabilities: ['api.read'] }))).rejects.toThrow(/ctx\.api unavailable/);
  });

  it('is stopped at its time limit', async () => {
    await expect(runnerWith().run(callOf('while (true) {}', { timeoutMs: 100 }))).rejects.toThrow(/exceeded CPU budget of 100ms/);
  });
});
