// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4 ▲5, #40399] The approval's own-write mark,
 * OBSERVED FROM INSIDE A SHIPPED BODY: a lowered hook body sees the same
 * provenance face an in-process handler sees.
 *
 * The approvals plugin's restore writes under a system context that carries
 * `approvalRestoreRequestId` and `approvalRestoreFlowName`; objectql's
 * `buildProvenance()` projects them onto `HookContext.provenance`, and
 * `buildSandboxContext` carries them across the sandbox boundary member by
 * member, as it carries `flowRunId`. An ordinary caller's context naming the
 * mark surfaces nothing, inside the VM as outside it.
 *
 * The wiring of `hook-provenance-signal.integration.test.ts`: the REAL
 * `ObjectQL` + REAL `SqlDriver` (better-sqlite3) + REAL `QuickJSScriptRunner`
 * behind `hookBodyRunnerFactory`, every assertion on what the body OBSERVED,
 * reported out through the `log` capability.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';
import {
  captureExpectedReadRefusals,
  type ExpectedReadRefusalCapture,
} from '../expected-read-refusal-noise.js';

const QUOTE = {
  name: 'probe_restore_quote',
  fields: {
    name: { type: 'text' },
    discount: { type: 'number' },
  },
};

const PROBE_SOURCE = `
  ctx.log.info('probe', {
    event: ctx.event,
    name: ctx.input ? ctx.input.name : null,
    provenanceType: typeof ctx.provenance,
    keys: ctx.provenance ? Object.keys(ctx.provenance).sort() : null,
    request: ctx.provenance ? ctx.provenance.approvalRestoreRequestId : null,
    flow: ctx.provenance ? ctx.provenance.approvalRestoreFlowName : null,
  });
`;

const ABSENT_TENANCY_TABLE = 'sys_organization';

const MARK = { approvalRestoreRequestId: 'areq_40399', approvalRestoreFlowName: 'discount_review' } as const;

describe('#40399 a lowered hook body sees the approval\'s own-write mark as an in-process hook does', () => {
  let engine: ObjectQL | null = null;
  let dir: string | null = null;
  let noise: ExpectedReadRefusalCapture | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
  });

  it('carries the mark on the restore\'s system write, and nothing on an ordinary write that names it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-40399-'));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    noise = captureExpectedReadRefusals([ABSENT_TENANCY_TABLE]);
    noise.captureDriver(driver);
    await driver.initObjects([QUOTE]);
    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(QUOTE as any, 'probe');

    const seen: any[] = [];
    const logger = { debug: () => {}, info: (_msg: string, meta?: any) => { seen.push(meta); }, warn: () => {}, error: () => {} };
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'probe', logger }));

    // The in-process face of the same writes, beside the body's.
    const inProcess: unknown[] = [];
    engine.registerHook('afterUpdate', async (ctx: any) => { inProcess.push(ctx.provenance); }, { object: 'probe_restore_quote' });
    bindHooksToEngine(engine, [{
      name: 'probe_restore_provenance',
      object: 'probe_restore_quote',
      events: ['afterUpdate'],
      body: { language: 'js', source: PROBE_SOURCE, capabilities: ['log'] },
    } as any], { packageId: 'probe' });

    await engine.insert('probe_restore_quote', { id: 'q1', name: 'quote', discount: 40 }, { context: { isSystem: true } } as any);
    seen.splice(0);

    // ── The restore: the approvals plugin's system context, marked.
    await engine.update('probe_restore_quote', { discount: 30 }, {
      where: { id: 'q1' }, context: { isSystem: true, userId: 'approver', ...MARK },
    } as any);
    const restore = seen.splice(0);
    expect(restore.map((o) => o.event)).toEqual(['afterUpdate']);
    expect(restore[0]).toMatchObject({
      provenanceType: 'object',
      keys: ['approvalRestoreFlowName', 'approvalRestoreRequestId'],
      request: 'areq_40399',
      flow: 'discount_review',
    });
    // The same face as the in-process handler's.
    expect(inProcess.splice(0)).toEqual([MARK]);

    // ── An ordinary caller's context naming the mark: nothing surfaces.
    await engine.update('probe_restore_quote', { discount: 35 }, {
      where: { id: 'q1' }, context: { userId: 'u_probe', positions: [], permissions: [], ...MARK },
    } as any);
    const forged = seen.splice(0);
    expect(forged.map((o) => o.event)).toEqual(['afterUpdate']);
    expect(forged[0]).toMatchObject({ provenanceType: 'undefined', request: null, flow: null });
    expect(inProcess.splice(0)).toEqual([undefined]);

    expect(noise?.tablesSeen() ?? ['no capture was installed']).toEqual([]);
  }, 30000);
});
