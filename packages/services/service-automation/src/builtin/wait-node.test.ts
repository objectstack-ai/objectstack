// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine } from '../engine.js';
import type { NodeExecutionResult, NodeExecutor } from '../engine.js';
import { InMemorySuspendedRunStore } from '../suspended-run-store.js';
import { registerSubflowNode } from './subflow-node.js';
import { registerWaitNode, parseIsoDuration, rearmSuspendedWaitTimers } from './wait-node.js';
import { RESUME_OPERATOR_ADMISSION } from '@objectstack/spec/contracts';
import type { AutomationResult, IJobService, JobHandler, JobSchedule, ResumeSignal } from '@objectstack/spec/contracts';
// #6758 — the wait tombstone's prescription is checked against BOTH gates an
// author's value must clear: the spec schema and `parseIsoDuration` above.
import { FlowNodeSchema } from '@objectstack/spec/automation';

function silentLogger() {
  return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } } as any;
}

/** ctx with no job service (timer degrades to suspend-only). */
function ctxNoJob() {
  return { logger: silentLogger(), getService() { throw new Error('no service'); } } as any;
}

/**
 * A fake job service that records `schedule()` calls and exposes the handler.
 *
 * `scheduleThrows` makes the arming call FAIL while the service itself stays
 * present and answering — the one remaining route to a timer pause that carries
 * the degraded `timer:<nodeId>` correlation on a host that HAS a job service, and
 * therefore the only fixture from which `cancelled` is still observable for that
 * shape. Since #18179 an unparseable duration no longer reaches it (the node is
 * refused before any of this), so the teardown case below had to move here.
 */
function fakeJobCtx(opts: { scheduleThrows?: boolean } = {}) {
  const scheduled: Array<{ name: string; schedule: JobSchedule; handler: JobHandler }> = [];
  const cancelled: string[] = [];
  const job: IJobService = {
    async schedule(name, schedule, handler) {
      if (opts.scheduleThrows) throw new Error('job queue unreachable');
      scheduled.push({ name, schedule, handler });
    },
    async cancel(name) { cancelled.push(name); },
    async trigger() {},
  };
  const ctx = { logger: silentLogger(), getService: (id: string) => (id === 'job' ? job : undefined) } as any;
  return { ctx, scheduled, cancelled };
}

/** The signal of an operator, who may continue a timed wait before its time. */
const operatorSignal = (): ResumeSignal => ({ [RESUME_OPERATOR_ADMISSION]: async () => true });

/** A marker executor that records the order it ran, to prove traversal resumed. */
function markerExecutor(ran: string[]): NodeExecutor {
  return { type: 'mark', async execute(node) { ran.push(node.id); return { success: true }; } };
}

const waitFlow = (waitConfig: Record<string, unknown>) => ({
  name: 'wait_flow',
  label: 'Wait Flow',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'pause', type: 'wait', label: 'Wait', waitEventConfig: waitConfig },
    { id: 'after', type: 'mark', label: 'After' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'pause' },
    { id: 'e2', source: 'pause', target: 'after' },
    { id: 'e3', source: 'after', target: 'end' },
  ],
});

describe('parseIsoDuration', () => {
  it('parses ISO-8601 durations to ms', () => {
    expect(parseIsoDuration('PT1H')).toBe(3_600_000);
    expect(parseIsoDuration('P3D')).toBe(259_200_000);
    expect(parseIsoDuration('PT90M')).toBe(5_400_000);
    expect(parseIsoDuration('P1DT12H')).toBe(129_600_000);
    expect(parseIsoDuration('PT30S')).toBe(30_000);
    expect(parseIsoDuration('P1W')).toBe(604_800_000);
  });
  it('treats a plain number / numeric string as ms', () => {
    expect(parseIsoDuration(5000)).toBe(5000);
    expect(parseIsoDuration('5000')).toBe(5000);
  });
  it('returns undefined for unparseable / non-positive input', () => {
    expect(parseIsoDuration('')).toBeUndefined();
    expect(parseIsoDuration('1 hour')).toBeUndefined();
    expect(parseIsoDuration('P')).toBeUndefined();
    expect(parseIsoDuration(0)).toBeUndefined();
    expect(parseIsoDuration(-5)).toBeUndefined();
    expect(parseIsoDuration(undefined)).toBeUndefined();
  });
});

/**
 * #6758 — the spec's own upgrade prescription, EXECUTED rather than read.
 *
 * `waitEventConfig.timeoutMs` is a #4158 tombstone whose message tells an
 * upgrading author which `timerDuration` value to write instead. That value has
 * to survive TWO gates, and each gate is blind to the other's failure:
 *
 *   1. **The schema.** `timerDuration` is `z.string()`, so an unquoted number is
 *      TS2322 at the authoring site and `expected string, received number` at
 *      the parse. This is what the message printed until #6758 — `parseIsoDuration`
 *      below does accept a bare JS number, which is where the wrong wording came
 *      from, but no number can REACH it through `timerDuration`.
 *   2. **This reader.** `z.string()` takes any string at all, so schema-green
 *      cannot tell `'60000'` from `'about a minute'` (the latter parses to
 *      `undefined` here and silently waits on nothing).
 *
 * The spec package can only check gate 1 — it does not depend on this one — so
 * the round trip is pinned here, where both halves are importable. Every value
 * is EXTRACTED from the live message, never compared to a copy: a hard-coded
 * `'60000'` would go green the moment someone reworded the prose, which is
 * exactly when this needs to be checked.
 *
 * [#25767] The `timeoutMs` tombstone was a ≤16.x retirement, and a retirement
 * kit lives one protocol major past the major it retired in: at 18 it left the
 * shape, so `timeoutMs` is a strict unknown key whose prescription lives in the
 * protocol upgrade guide, which this package does not read. The `timeout`
 * misspelling's `guidance` entry is the channel still printing a
 * `timerDuration` value here, so it is the one held to the round trip.
 */
describe("the spec's `timeoutMs` → `timerDuration` prescription round-trips (#6758)", () => {
  const waitNode = (waitEventConfig: Record<string, unknown>) => ({
    id: 'w', type: 'wait', label: 'Wait', waitEventConfig,
  });
  const issueMessage = (waitEventConfig: Record<string, unknown>, code: string) => {
    const result = FlowNodeSchema.safeParse(waitNode(waitEventConfig));
    expect(result.success).toBe(false);
    return result.error!.issues.find((i) => i.code === code)?.message;
  };

  it('every `timerDuration` it prints parses AND yields the wait it promises', () => {
    // The `timeout` misspelling's `guidance` entry repeats the advice to an
    // author who has had no first failure to learn from. ([#25767] The
    // `timeoutMs` tombstone, the first channel until the ≤16.x kits aged out,
    // is pinned below as the strict refusal it is now.)
    const guidance = issueMessage({ eventType: 'timer', timeout: 60_000 }, 'unrecognized_keys');

    for (const [channel, message] of Object.entries({ guidance })) {
      // Anti-vacuity: gut either channel and this fails, rather than the loop
      // below passing because it found nothing to check.
      expect(message, `${channel}: raised no message at all`).toBeDefined();
      const printed = [...message!.matchAll(/`timerDuration:\s*([^`]+)`/g)].map((m) => m[1]);
      expect(printed.length, `${channel} must PRINT a \`timerDuration\` value to copy`)
        .toBeGreaterThan(0);

      for (const literal of printed) {
        // Read the literal exactly as an author retypes it: `'60000'` is a
        // string, a bare `60000` is a number — and that gap IS the defect.
        const authored: unknown = JSON.parse(literal.replace(/^'(.*)'$/, '"$1"'));

        // Gate 1 — the schema.
        const parsed = FlowNodeSchema.safeParse(waitNode({ eventType: 'timer', timerDuration: authored }));
        expect(
          parsed.success,
          `${channel} prints \`timerDuration: ${literal}\`, but the spec REJECTS it: `
          + JSON.stringify(parsed.error?.issues),
        ).toBe(true);

        // Gate 2 — this reader. A wait it cannot parse is a wait on nothing.
        const ms = parseIsoDuration(parsed.data!.waitEventConfig?.timerDuration);
        expect(ms, `${channel} prints \`timerDuration: ${literal}\`, which this reader cannot parse`)
          .toBeGreaterThan(0);
      }
    }

  });

  it('[#25767] the aged-out `timeoutMs` is refused as a strict unknown key naming the upgrade guide', () => {
    // Its kit (tombstone, entry, conversion) left at 18 under the one-major
    // rule, so the prescription that used to equate `timeoutMs: N` with a
    // `timerDuration` lives in the guide now, and the parse says where.
    const message = issueMessage({ eventType: 'timer', timeoutMs: 60_000 }, 'unrecognized_keys');
    expect(message).toMatch(/`timeoutMs`/);
    expect(message).toContain('https://objectstack.ai/docs/protocol-upgrade');
  });
});

describe('wait node executor', () => {
  let engine: AutomationEngine;
  let ran: string[];

  beforeEach(() => {
    engine = new AutomationEngine(silentLogger());
    ran = [];
    engine.registerNodeExecutor(markerExecutor(ran));
  });

  it('suspends the run on entry; an operator continues it downstream before its time', async () => {
    registerWaitNode(engine, ctxNoJob());
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration: 'PT1H' }));

    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(paused.runId).toBeTruthy();
    expect(ran).toEqual([]); // downstream not yet run — the wait held the run

    const suspended = engine.listSuspendedRuns();
    expect(suspended).toHaveLength(1);
    expect(suspended[0]).toMatchObject({ nodeId: 'pause', flowName: 'wait_flow' });

    const resumed = await engine.resume(paused.runId!, operatorSignal());
    expect(resumed.success).toBe(true);
    expect(resumed.status).toBeUndefined(); // ran to completion
    expect(ran).toEqual(['after']); // traversal continued past the wait
  });

  it('schedules a one-shot job that resumes the run when a job service is present', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration: 'PT2H' }));

    const before = Date.now();
    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(ran).toEqual([]);

    // A single one-shot job was scheduled ~2h out.
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].schedule.type).toBe('once');
    const at = new Date(scheduled[0].schedule.at!).getTime();
    expect(at).toBeGreaterThanOrEqual(before + 7_200_000 - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 7_200_000 + 1000);

    // Firing the scheduled handler resumes the run + cancels the one-shot.
    await scheduled[0].handler({ jobId: scheduled[0].name });
    expect(ran).toEqual(['after']);
    expect(cancelled).toContain(scheduled[0].name);
  });

  it('suspends on a named signal and resumes when the signal arrives', async () => {
    registerWaitNode(engine, ctxNoJob());
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'signal', signalName: 'contract.renewed' }));

    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(engine.listSuspendedRuns()[0]).toMatchObject({ nodeId: 'pause', correlation: 'contract.renewed' });

    const resumed = await engine.resume(paused.runId!);
    expect(resumed.success).toBe(true);
    expect(ran).toEqual(['after']);
  });
});

/**
 * #5512 — the one-shot wake-up job is dropped when the run leaves the wait node,
 * whichever route it leaves by.
 *
 * The reported symptom: a `wait P1D` pause resumed early through the REST resume
 * endpoint ran to completion while its `flow-wait:<runId>:<nodeId>` one-shot
 * stayed `active` in `sys_job` with tomorrow's deadline — for 24h it read as "a run is still waiting
 * to be woken", and then fired a ghost `resume` at a run that had completed the
 * day before. Only the timer's OWN callback dropped its job.
 *
 * `cancelled` here is the fake job service's log of `IJobService.cancel(name)` —
 * the call the DbJobAdapter turns into `active: false` on the `sys_job` row.
 */
describe('wait timer teardown when the pause ends another way (#5512)', () => {
  let engine: AutomationEngine;
  let ran: string[];

  beforeEach(() => {
    engine = new AutomationEngine(silentLogger());
    ran = [];
    engine.registerNodeExecutor(markerExecutor(ran));
  });

  it('cancels the one-shot when an operator cuts a timer wait short', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration: 'P1D' }));

    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(scheduled).toHaveLength(1); // armed for +24h
    expect(cancelled).toEqual([]);

    // The REST resume door, as an operator uses it: no job involvement.
    const resumed = await engine.resume(paused.runId!, operatorSignal());
    expect(resumed.success).toBe(true);
    expect(ran).toEqual(['after']); // the run completed
    expect(engine.listSuspendedRuns()).toEqual([]);

    // …and tomorrow's wake-up is gone with it, instead of lingering `active`.
    expect(cancelled).toEqual([scheduled[0].name]);
    expect(scheduled[0].name).toBe(`flow-wait:${paused.runId}:pause`);
  });

  it('cancels the one-shot when the parked run is cancelled (ADR-0044)', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration: 'P1D' }));

    const paused = await engine.execute('wait_flow');
    expect(await engine.cancelRun(paused.runId!, 'window abandoned')).toBe(true);

    expect(cancelled).toEqual([scheduled[0].name]);
    expect(ran).toEqual([]); // cancelled, not continued
  });

  it('cancels the re-armed one-shot too (cold boot, then an operator resume)', async () => {
    const store = new InMemorySuspendedRunStore();
    const config = { eventType: 'timer', timerDuration: 'P1D' };

    // Process 1: suspend at the wait, then "die".
    const boot1 = fakeJobCtx();
    const e1 = new AutomationEngine(silentLogger());
    e1.registerNodeExecutor(markerExecutor([]));
    registerWaitNode(e1, boot1.ctx);
    e1.setSuspendedRunStore(store);
    e1.registerFlow('wait_flow', waitFlow(config));
    const paused = await e1.execute('wait_flow');

    // Process 2: cold boot + re-arm, then an operator resumes the run by hand.
    const boot2 = fakeJobCtx();
    registerWaitNode(engine, boot2.ctx);
    engine.setSuspendedRunStore(store);
    engine.registerFlow('wait_flow', waitFlow(config));
    const job = boot2.ctx.getService('job') as IJobService;
    expect(await rearmSuspendedWaitTimers(engine, store, job, silentLogger())).toBe(1);
    expect(boot2.scheduled).toHaveLength(1);

    const resumed = await engine.resume(paused.runId!, operatorSignal());
    expect(resumed.success).toBe(true);
    expect(ran).toEqual(['after']);
    // The re-armed job carries the same name, so the same teardown reaches it.
    expect(boot2.cancelled).toEqual([`flow-wait:${paused.runId}:pause`]);
  });

  it('cancels nothing for a signal wait — it armed no job to cancel', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'signal', signalName: 'contract.renewed' }));

    const paused = await engine.execute('wait_flow');
    expect(scheduled).toEqual([]);
    const resumed = await engine.resume(paused.runId!);

    expect(resumed.success).toBe(true);
    expect(ran).toEqual(['after']);
    // The correlation of a signal wait is the AUTHOR's signal name, not a job
    // name — the teardown must not hand it to `cancel()`.
    expect(cancelled).toEqual([]);
  });

  it('cancels nothing for a timer wait that armed no job (the arming call failed)', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx({ scheduleThrows: true });
    registerWaitNode(engine, ctx);
    // A job service that is PRESENT and answering, whose `schedule` throws: the
    // run still suspends (degrade-don't-crash — only auto-resume is lost) and
    // carries the degraded `timer:<nodeId>` correlation instead of a job name, so
    // the teardown must not hand that string to `cancel()`.
    //
    // ⚠️ The fixture MOVED. This case used to be spelled
    // `{ timerDuration: 'not-a-duration' }`, because an unparseable duration
    // reached the same degraded return — and the comment here said that residual
    // had no card and named this very fixture as its repro. #18179 is that card,
    // and it closed the route: an unparseable, zero or negative duration is now
    // REFUSED before the node suspends at all (pinned in the `#18179` block
    // below). So the fixture moved to the shape that still reaches this branch.
    // What this test is about is the TEARDOWN, and that is unchanged.
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration: 'P1D' }));

    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(scheduled).toEqual([]); // the arming call threw, so no job was recorded
    expect(engine.listSuspendedRuns()[0]).toMatchObject({ correlation: 'timer:pause' });

    const resumed = await engine.resume(paused.runId!, operatorSignal());
    expect(resumed.success).toBe(true);
    expect(cancelled).toEqual([]);
  });

  it('still cancels exactly once when the timer itself fires (idempotent teardown)', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration: 'PT2H' }));

    const paused = await engine.execute('wait_flow');
    await scheduled[0].handler({ jobId: scheduled[0].name });

    expect(ran).toEqual(['after']);
    // Two teardowns now cover this path — the release hook (the run left the
    // node) and the one-shot's own `finally` (the job had its single shot) — and
    // they target the same name. `cancel` is idempotent, so what is pinned is
    // "cancelled, and nothing else cancelled"; the call COUNT is deliberately
    // not pinned, since which of the two fires is not a behavioural promise.
    expect(cancelled.length).toBeGreaterThan(0);
    expect([...new Set(cancelled)]).toEqual([`flow-wait:${paused.runId}:pause`]);
  });
});

/**
 * #18179 — the #17928 hole reached through a DIFFERENT DOOR.
 *
 * #17928 closed the ABSENT `waitEventConfig` block: the contract now requires the
 * block, and requires a non-blank `timerDuration` under `eventType: 'timer'`.
 * Neither half can evaluate the string. `timerDuration` is `z.string()`, so
 * `'not-a-duration'`, `'P'`, `'PT0S'`, `'0'` and `'-5'` all SAVE — and
 * `parseIsoDuration` answers `undefined` for every one of them, exactly as it did
 * for the absent key.
 *
 * ⭐ The premise leg below is what makes this card's evidence stronger than
 * #17928's, not weaker. Those documents had to be STAGED (the block stripped after
 * registration, because the parse refuses it). These need no staging at all:
 * `registerFlow` parses them clean, so every reading here is of a document an
 * author can save from the designer's own screen.
 *
 * What moved, on each channel — the same channels #17928's characterization
 * measured, so the two rows can be read side by side:
 *
 * | channel                  | before #18179                      | pinned now                                   |
 * | ------------------------ | ---------------------------------- | -------------------------------------------- |
 * | `engine.execute()`       | `{ success: true, suspend: true }` | run FAILS, node status `failure`             |
 * | suspended runs           | one, parked forever                | none — the run never suspends                 |
 * | persisted `waitUntil`    | absent ⇒ cold-boot re-arm blind    | nothing persisted, because nothing parks      |
 * | scheduled jobs           | none, with a job service ANSWERING | none, and the run is refused instead          |
 * | log lines during the run | **0 at any level**                 | a `warn` naming the node, the value, the fix  |
 * | `errorClass`             | n/a — it reported success          | `'guard'` — a `fault` edge cannot route it    |
 *
 * ⛔ A warning-only fix would have left every other row where it was. The run
 * would still park forever; only the operator's chance of noticing would change.
 */
describe('an unparseable, zero or negative `timerDuration` is REFUSED, not parked (#18179)', () => {
  type LogLine = { level: string; text: string };

  /**
   * Every level the `Logger` contract offers funnelled into ONE ordered sink, so
   * "did anything at all get logged" is answerable rather than "did the level I
   * happened to spy on get logged" — the reading that carried #17928 was a zero
   * across all four.
   */
  function recordingLogger(sink: LogLine[]): any {
    const at = (level: string) => (...args: unknown[]) => {
      sink.push({ level, text: args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') });
    };
    const logger = { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug'), child: () => logger };
    return logger;
  }

  /**
   * One real, engine-driven run of a timer wait, reporting every channel above.
   *
   * The executor's own return value is captured by wrapping the executor
   * `registerWaitNode` publishes, so the value recorded is the one the ENGINE
   * received from a genuine run — never a second invocation staged by the test.
   */
  async function runTimerWait(timerDuration: unknown) {
    const logs: LogLine[] = [];
    const ran: string[] = [];
    const engine = new AutomationEngine(recordingLogger(logs));
    const store = new InMemorySuspendedRunStore();
    engine.setSuspendedRunStore(store);
    engine.registerNodeExecutor(markerExecutor(ran));

    // A job service that is PRESENT and answering — the instrument for "was a
    // wake-up armed", and the composition in which the old silence was total.
    const scheduled: Array<{ name: string; schedule: JobSchedule }> = [];
    const job: IJobService = {
      async schedule(name, schedule) { scheduled.push({ name, schedule }); },
      async cancel() {},
      async trigger() {},
    };
    const ctx = { logger: recordingLogger(logs), getService: (id: string) => (id === 'job' ? job : undefined) } as any;

    let returned: NodeExecutionResult | undefined;
    const realRegister = engine.registerNodeExecutor.bind(engine);
    const patchable = engine as unknown as { registerNodeExecutor: (e: NodeExecutor) => void };
    patchable.registerNodeExecutor = (exec: NodeExecutor) => {
      if (exec.type !== 'wait') return realRegister(exec);
      const inner = exec.execute.bind(exec);
      return realRegister({
        ...exec,
        async execute(n, v, c) { const r = await inner(n, v, c); returned = r; return r; },
      });
    };
    registerWaitNode(engine, ctx);
    delete (engine as unknown as Record<string, unknown>).registerNodeExecutor;

    engine.registerFlow('wait_flow', waitFlow({ eventType: 'timer', timerDuration }));
    // Production seals the vocabulary at `kernel:bootstrapped`
    // (`AutomationServicePlugin`); sealing here keeps the engine's own "never
    // sealed" warning out of the window, so a line seen during the run is one the
    // NODE produced.
    engine.sealNodeTypeVocabulary();
    const from = logs.length;
    const result = await engine.execute('wait_flow');
    return {
      result,
      returned,
      scheduled,
      ran,
      suspended: engine.listSuspendedRuns(),
      stored: await store.list(),
      logsDuringRun: logs.slice(from),
    };
  }

  const nodeStatus = (result: AutomationResult, nodeId: string) =>
    result.summary?.nodes?.find((n) => n.nodeId === nodeId)?.status;

  /**
   * Every spelling that SAVES and yields no wait. Unparseable, the empty ISO
   * designator, two zero-valued spellings (one ISO, one bare millisecond count)
   * and a negative one — the zero/negative half is not a separate verdict,
   * because `'PT0S'` is not a short wait, it is a deadline already past.
   */
  const UNUSABLE = ['not-a-duration', '1 hour', 'P', 'PT0S', 'PT0H0M0S', '0', '-5'] as const;

  it('⭐ premise — the contract ACCEPTS every one of these, so they reach the executor UNSTAGED', () => {
    for (const timerDuration of UNUSABLE) {
      const parsed = FlowNodeSchema.safeParse({
        id: 'pause', type: 'wait', label: 'Wait',
        waitEventConfig: { eventType: 'timer', timerDuration },
      });
      expect(parsed.success, `the contract still accepts \`timerDuration: '${timerDuration}'\``).toBe(true);
      // Both halves, or the refusals below could be pinning a document that never
      // existed: the contract lets it through AND the reader answers nothing.
      expect(parseIsoDuration(timerDuration), `\`${timerDuration}\` must yield no duration`).toBeUndefined();
    }
    // CONTROL — #17928's half is still in place, so what this block measures is
    // the gap that contract deliberately left, not the absence of a contract.
    expect(FlowNodeSchema.safeParse({
      id: 'pause', type: 'wait', label: 'Wait',
      waitEventConfig: { eventType: 'timer', timerDuration: '   ' },
    }).success, 'a BLANK duration is still refused at the parse').toBe(false);
  });

  it.each(UNUSABLE)(
    'fails the run with a named, LOGGED guard refusal for %o — never a silent suspension reporting success',
    async (timerDuration) => {
      const m = await runTimerWait(timerDuration);

      // ① ⭐ the whole reversal, on the run's own verdict
      expect(m.result.success).toBe(false);
      expect(m.result.status).toBe('failed');
      expect(m.result.status).not.toBe('paused');
      expect(nodeStatus(m.result, 'pause'), 'the run reached the wait node and failed AT it').toBe('failure');
      expect(m.ran, 'nothing downstream of the wait ran').toEqual([]);

      // ② the executor's return: a guard refusal, so a `fault` edge cannot route
      //    a metadata defect into a handler that then reports success
      expect(m.returned?.success).toBe(false);
      expect(m.returned?.errorClass).toBe('guard');
      expect(m.returned?.suspend).toBeUndefined();
      expect(m.returned?.error).toContain('timerDuration');
      expect(m.returned?.error).toContain('pause');

      // ③ nothing parked, nothing armed, nothing persisted — where the old
      //    behaviour left a run in the suspension ledger AND in the durable store
      expect(m.suspended).toEqual([]);
      expect(m.stored).toEqual([]);
      expect(m.scheduled).toEqual([]);

      // ④ ⭐ the silence is gone. With a job service ANSWERING, the old reading
      //    here was [] at every level — that zero is what made the hang
      //    unobservable, and neither existing branch could produce a line: the
      //    arming guard failed on `at`, and the `!job` fallback needs no job.
      const named = m.logsDuringRun.find((l) => l.level === 'warn' && l.text.includes("node 'pause'"));
      expect(named, 'the refusal names the node in the log, not only in the step record').toBeDefined();
      expect(named!.text).toContain('timerDuration');
      // the offending value travels with the complaint…
      expect(named!.text).toContain(JSON.stringify(timerDuration));
      // …and so does the remedy, so an operator can fix the flow from this line
      expect(named!.text).toContain("timerDuration: 'PT1H'");
    },
  );

  it('quotes the authored value rather than splicing it — a newline cannot split the alarm (#5737)', async () => {
    // `timerDuration` is author-controlled foreign text on a log record. Spliced
    // raw, a value carrying a newline breaks the warning into physical lines of
    // which only the first carries its level — the hazard #5737 measured from the
    // driver side, arriving here from the authoring side.
    const m = await runTimerWait('not\na duration');

    const named = m.logsDuringRun.find((l) => l.level === 'warn' && l.text.includes("node 'pause'"));
    expect(named, 'the value still saves and is still refused').toBeDefined();
    expect(named!.text, 'one physical line').not.toContain('\n');
    expect(named!.text, 'the newline is present, escaped').toContain('\\n');
  });

  it('CONTROL — a parseable duration still suspends, arms the one-shot and persists the deadline', async () => {
    const control = await runTimerWait('PT1H');

    // A wake-up job IS armed, one shot…
    expect(control.scheduled).toHaveLength(1);
    expect(control.scheduled[0].schedule.type).toBe('once');
    // …the deadline IS persisted, under the key the cold-boot re-arm pass reads…
    const vars = (control.stored[0]?.variables ?? {}) as Record<string, unknown>;
    expect(typeof vars['pause.waitUntil']).toBe('string');
    expect(control.returned?.output).toEqual({ waitUntil: vars['pause.waitUntil'] });
    // …and the run parks, successfully, exactly as before this change.
    expect(control.result.status).toBe('paused');
    expect(control.result.success).toBe(true);
    expect(control.suspended).toHaveLength(1);
    // …saying nothing, because a legitimate pause owes no complaint.
    expect(control.logsDuringRun.filter((l) => l.level === 'warn' || l.level === 'error')).toEqual([]);

    // ⇒ the instrument discriminates: every channel that reads non-zero here
    //    reads the opposite above, so the refusals are the DURATION and not a
    //    harness that fails everything.
  });
});

/**
 * The other half of "when may the one-shot disarm itself?" (#5529).
 *
 * #5512 gave the RUN-side question a hook (`onSuspensionReleased` — the pause
 * ended, so drop the job). The JOB-side question stayed in the timer callback's
 * `finally`, and that `finally` read nothing: `engine.resume()` reports failure
 * by RETURNING a code, so a shot that consumed the pause and a shot that missed
 * it looked identical, and both were cancelled. On `STORE_UNAVAILABLE` — the
 * durable store unreadable, so per #4420 the pause is emphatically NOT gone —
 * that cancelled the only thing left that would ever wake the run.
 *
 * Reachability was not equal across the two sites when these tests were built,
 * and they were shaped to say so rather than to look symmetric: `resumeInternal`
 * read the durable store only on a MISS of the engine's in-memory map, and a run
 * that paused in this process was answered from memory for the life of its
 * suspension. So the end-to-end specimen below is the **re-arm** callback (fresh
 * process, empty map, store consulted for real), while the arming callback's
 * branch was latent by construction and is pinned at the handler level, with the
 * code injected rather than provoked.
 *
 * [#13617] The asymmetry is gone — a store-backed engine now reads the store on
 * every resume — but the arming-path specimen below is unchanged on purpose: it
 * runs on an engine with NO store at all, where there is no store read to fail,
 * so what it pins is still the handler's branch and the arming site's routing
 * through it, not a reachability claim.
 */
describe('wait timer one-shot vs. a shot that never consumed the pause (#5529)', () => {
  /** A logger that keeps its `error` lines so the diagnostic can be asserted. */
  function capturingLogger() {
    const errors: string[] = [];
    // Since #5737 the cause is in the record's meta — `error(message, error?,
    // meta?)`, the `Logger` contract's third slot — so this captures it too.
    const causes: string[] = [];
    const logger = {
      info() {}, warn() {}, debug() {},
      error(msg: string, _error?: unknown, meta?: Record<string, unknown>) {
        errors.push(msg);
        causes.push(String((meta as { error?: unknown } | undefined)?.error ?? ''));
      },
      child() { return logger; },
    } as any;
    return { logger, errors, causes };
  }

  /**
   * A durable store that is fully working except that `load` — the read
   * `resumeInternal` makes on a cache miss — is unreachable. Everything else
   * delegates, so the underlying rows stay inspectable: that is how these tests
   * prove the pause SURVIVED the failed shot instead of assuming it.
   */
  function storeWithUnreadableLoad(inner: InMemorySuspendedRunStore) {
    return {
      inner,
      async save(run: any) { return inner.save(run); },
      async load(_runId: string): Promise<any> { throw new Error('connection refused'); },
      async delete(runId: string) { return inner.delete(runId); },
      async list() { return inner.list(); },
    };
  }

  const config = { eventType: 'timer', timerDuration: 'P1D' };

  /**
   * Suspend a run in "process 1", then cold-boot "process 2" whose durable
   * `load` is broken, and let its re-arm pass re-schedule the wake-up. Returns
   * the re-armed job so a test can fire it.
   */
  async function coldBootWithBrokenLoad() {
    const inner = new InMemorySuspendedRunStore();
    const boot1 = fakeJobCtx();
    const e1 = new AutomationEngine(silentLogger());
    e1.registerNodeExecutor(markerExecutor([]));
    registerWaitNode(e1, boot1.ctx);
    e1.setSuspendedRunStore(inner);
    e1.registerFlow('wait_flow', waitFlow(config));
    const paused = await e1.execute('wait_flow');
    expect(paused.status).toBe('paused');

    // Process 2: same durable rows, but the resume-time read fails.
    const broken = storeWithUnreadableLoad(inner);
    const boot2 = fakeJobCtx();
    const ran: string[] = [];
    const e2 = new AutomationEngine(silentLogger());
    e2.registerNodeExecutor(markerExecutor(ran));
    registerWaitNode(e2, boot2.ctx);
    e2.setSuspendedRunStore(broken as any);
    e2.registerFlow('wait_flow', waitFlow(config));

    const { logger, errors, causes } = capturingLogger();
    const job = boot2.ctx.getService('job') as IJobService;
    // The deadline is +24h, so the re-arm re-schedules rather than resuming now.
    expect(await rearmSuspendedWaitTimers(e2, broken as any, job, logger)).toBe(1);
    expect(boot2.scheduled).toHaveLength(1);
    expect(boot2.cancelled).toEqual([]);

    return { paused, inner, boot2, ran, errors, causes, jobName: `flow-wait:${paused.runId}:pause` };
  }

  it('re-arm path: a STORE_UNAVAILABLE shot leaves the one-shot ARMED', async () => {
    const { paused, inner, boot2, ran, jobName } = await coldBootWithBrokenLoad();

    // The deadline arrives and the wake-up fires — into an unreachable store.
    await boot2.scheduled[0].handler({ jobId: jobName });

    // The pause was never consumed: the run is still parked, its row still there.
    expect(ran).toEqual([]);
    expect((await inner.list()).map((r) => r.runId)).toEqual([paused.runId]);
    // …so the job that would wake it MUST survive. This is the regression: the
    // unconditional `finally` cancelled here, and nothing would have re-armed
    // until the next process start.
    expect(boot2.cancelled).toEqual([]);
  });

  it('re-arm path: the failed shot is reported at error, naming the job and the run', async () => {
    const { paused, boot2, errors, causes, jobName } = await coldBootWithBrokenLoad();
    await boot2.scheduled[0].handler({ jobId: jobName });

    // Previously silent: the callback discarded the result without a single line.
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(jobName);
    expect(errors[0]).toContain(paused.runId!);
    // Both remedies an operator can act on, and the reason the job was kept.
    expect(errors[0]).toMatch(/left ARMED on purpose/);
    expect(errors[0]).toMatch(new RegExp(`trigger\\('${jobName}'\\)`));
    expect(errors[0]).toMatch(new RegExp(`resume\\('${paused.runId}'\\)`));
    // The resume envelope's reason still reaches the record — in its meta since
    // #5737, because the engine composes that envelope by interpolating the
    // driver's own message into it and a driver's message can be multi-line.
    expect(causes[0]).toContain('connection refused');
    expect(errors[0]).not.toContain('connection refused');
  });

  it('re-arm path: a shot that DOES resume still disarms the one-shot (unchanged)', async () => {
    // Same cold boot, working store — the branch must not have swallowed the
    // ordinary teardown along with the failing one.
    const inner = new InMemorySuspendedRunStore();
    const boot1 = fakeJobCtx();
    const e1 = new AutomationEngine(silentLogger());
    e1.registerNodeExecutor(markerExecutor([]));
    registerWaitNode(e1, boot1.ctx);
    e1.setSuspendedRunStore(inner);
    e1.registerFlow('wait_flow', waitFlow(config));
    const paused = await e1.execute('wait_flow');

    const ran: string[] = [];
    const boot2 = fakeJobCtx();
    const e2 = new AutomationEngine(silentLogger());
    e2.registerNodeExecutor(markerExecutor(ran));
    registerWaitNode(e2, boot2.ctx);
    e2.setSuspendedRunStore(inner);
    e2.registerFlow('wait_flow', waitFlow(config));
    const { logger, errors } = capturingLogger();
    await rearmSuspendedWaitTimers(e2, inner, boot2.ctx.getService('job') as IJobService, logger);

    await boot2.scheduled[0].handler({ jobId: boot2.scheduled[0].name });

    expect(ran).toEqual(['after']);
    expect([...new Set(boot2.cancelled)]).toEqual([`flow-wait:${paused.runId}:pause`]);
    expect(errors).toEqual([]);
  });

  it('arming path: the same handler keeps the job armed on STORE_UNAVAILABLE', async () => {
    // The arming callback shares one handler with the re-arm callback, so this
    // pins the branch on THAT site too. The code is injected, not provoked, and
    // [#13617] did not change that: this engine is built with NO store, so no
    // resume of it can produce STORE_UNAVAILABLE however it reads. What is
    // verified is the handler's branch, and that the arming site routes through
    // it rather than keeping its own `finally`.
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    const engine = new AutomationEngine(silentLogger());
    const ran: string[] = [];
    engine.registerNodeExecutor(markerExecutor(ran));
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow(config));

    const paused = await engine.execute('wait_flow');
    expect(scheduled).toHaveLength(1);

    engine.resume = async () => ({
      success: false,
      code: 'STORE_UNAVAILABLE',
      error: `Durable suspended-run store unreachable for run '${paused.runId}'`,
    });
    await scheduled[0].handler({ jobId: scheduled[0].name });

    expect(cancelled).toEqual([]);
    expect(ran).toEqual([]);
  });

  it('RESUME_IN_PROGRESS still disarms — the other resume owns the pause', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    const engine = new AutomationEngine(silentLogger());
    const ran: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    engine.registerNodeExecutor({
      type: 'mark',
      async execute(node) { ran.push(node.id); await gate; return { success: true }; },
    });
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow(config));
    const paused = await engine.execute('wait_flow');

    // A concurrent resume claims the pause and parks inside the next node.
    const inFlight = engine.resume(paused.runId!, operatorSignal());
    await new Promise((r) => setTimeout(r, 10));
    expect(ran).toEqual(['after']); // it really is mid-flight, holding the guard

    // Ignore the release-hook teardown that claim already triggered, so what is
    // asserted below can only have come from the timer's own settle step.
    cancelled.length = 0;
    await scheduled[0].handler({ jobId: scheduled[0].name });
    expect(cancelled).toEqual([`flow-wait:${paused.runId}:pause`]);

    release();
    expect((await inFlight).success).toBe(true);
  });

  it('a thrown resume still disarms — a throw is not a store outage', async () => {
    const { ctx, scheduled, cancelled } = fakeJobCtx();
    const engine = new AutomationEngine(silentLogger());
    engine.registerNodeExecutor(markerExecutor([]));
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', waitFlow(config));
    await engine.execute('wait_flow');

    engine.resume = async () => { throw new Error('boom'); };
    await expect(scheduled[0].handler({ jobId: scheduled[0].name })).rejects.toThrow('boom');
    expect(cancelled).toEqual([scheduled[0].name]);
  });
});

/**
 * The loose `config.*` back door the executor used to read alongside
 * `waitEventConfig` graduated into the ADR-0087 D2 conversion layer
 * (`flow-node-wait-event-config-lift`, #4045), so the executor now reads the
 * declared block only (PD #12).
 *
 * These go through `registerFlow`, which is the seam that applies the conversion
 * — so they prove the graduation end-to-end on a legacy source, not merely that
 * the executor stopped looking. Since 18 (#23543 F3) that seam is the STORED
 * flow's: the conversion left the authoring load path, and an authored loose key
 * is refused by the flow parse, so these read as "a stored row still runs". Both spellings under test (`duration`, `signal`)
 * are ones the spec never declared; they existed only as the tail of the `??`
 * chains this change deleted.
 */
describe('wait config graduation — legacy loose `config` still works via the conversion (#4045)', () => {
  let engine: AutomationEngine;
  let ran: string[];

  /** The same flow, but authored the legacy way: event keys loose under `config`. */
  const looseWaitFlow = (config: Record<string, unknown>) => ({
    ...waitFlow({ eventType: 'timer' }),
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'pause', type: 'wait', label: 'Wait', config },
      { id: 'after', type: 'mark', label: 'After' },
      { id: 'end', type: 'end', label: 'End' },
    ],
  });

  beforeEach(() => {
    engine = new AutomationEngine(silentLogger());
    ran = [];
    engine.registerNodeExecutor(markerExecutor(ran));
  });

  it('schedules the same timer from a loose `config.duration` (undeclared spelling, no eventType)', async () => {
    const { ctx, scheduled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    // No eventType anywhere: the conversion stamps the executor's own 'timer'
    // default, without which the converted flow would not even parse.
    engine.registerFlow('wait_flow', looseWaitFlow({ duration: 'PT2H' }));

    const before = Date.now();
    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(ran).toEqual([]);

    expect(scheduled).toHaveLength(1);
    const at = new Date(scheduled[0].schedule.at!).getTime();
    expect(at).toBeGreaterThanOrEqual(before + 7_200_000 - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 7_200_000 + 1000);
  });

  it('suspends on a loose `config.signal` (undeclared spelling) as its declared counterpart', async () => {
    registerWaitNode(engine, ctxNoJob());
    engine.registerFlow('wait_flow', looseWaitFlow({ eventType: 'signal', signal: 'contract.renewed' }));

    const paused = await engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    expect(engine.listSuspendedRuns()[0]).toMatchObject({ nodeId: 'pause', correlation: 'contract.renewed' });

    const resumed = await engine.resume(paused.runId!);
    expect(resumed.success).toBe(true);
    expect(ran).toEqual(['after']);
  });

  // It pins the EXECUTOR's side of the precedence (a declared value is what gets
  // read) — the half a future "simplification" of the lift could silently
  // invert — and, since #23543 F3, the lift's: the shadowed loose key is
  // deleted at this seam, or the stored row would not parse at all.
  it('reads the declared value, not its loose counterpart, when both are present', async () => {
    const { ctx, scheduled } = fakeJobCtx();
    registerWaitNode(engine, ctx);
    engine.registerFlow('wait_flow', {
      ...waitFlow({ eventType: 'timer' }),
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'pause',
          type: 'wait',
          label: 'Wait',
          waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' },
          config: { duration: 'PT9H' },
        },
        { id: 'after', type: 'mark', label: 'After' },
        { id: 'end', type: 'end', label: 'End' },
      ],
    });

    const pause = (await engine.getFlow('wait_flow'))!.nodes.find((n) => n.id === 'pause')!;
    expect(pause.config).toEqual({});
    const before = Date.now();
    await engine.execute('wait_flow');
    // 1h (declared) — not 9h (loose). Same precedence the deleted `??` had.
    const at = new Date(scheduled[0].schedule.at!).getTime();
    expect(at).toBeLessThanOrEqual(before + 3_600_000 + 1000);
  });
});

describe('rearmSuspendedWaitTimers (cold-boot timer re-arm)', () => {
  /** Boot a fresh engine wired to `store` with the wait flow registered — one "process". */
  function bootEngine(store: InMemorySuspendedRunStore, ctx: any, waitConfig: Record<string, unknown>) {
    const engine = new AutomationEngine(silentLogger());
    const ran: string[] = [];
    engine.registerNodeExecutor(markerExecutor(ran));
    registerWaitNode(engine, ctx);
    engine.setSuspendedRunStore(store);
    engine.registerFlow('wait_flow', waitFlow(waitConfig));
    return { engine, ran };
  }

  it('re-schedules a future timer on a new engine and resumes when it fires', async () => {
    const store = new InMemorySuspendedRunStore();
    const config = { eventType: 'timer', timerDuration: 'PT2H' };

    // Process 1: suspend at the wait, then "die" (engine discarded).
    const boot1 = fakeJobCtx();
    const a = bootEngine(store, boot1.ctx, config);
    const paused = await a.engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    const storedAt = boot1.scheduled[0]?.schedule.at;
    expect(storedAt).toBeTruthy();

    // Process 2: cold boot — fresh engine + fresh (empty) job service.
    const boot2 = fakeJobCtx();
    const b = bootEngine(store, boot2.ctx, config);
    const job = boot2.ctx.getService('job') as IJobService;
    const rearmed = await rearmSuspendedWaitTimers(b.engine, store, job, silentLogger());
    expect(rearmed).toBe(1);

    // Same one-shot job name + the persisted deadline (not a fresh now+2h).
    expect(boot2.scheduled).toHaveLength(1);
    expect(boot2.scheduled[0].name).toBe(`flow-wait:${paused.runId}:pause`);
    expect(boot2.scheduled[0].schedule).toMatchObject({ type: 'once', at: storedAt });

    // Firing the re-armed job resumes the run on the new engine.
    await boot2.scheduled[0].handler({ jobId: boot2.scheduled[0].name });
    expect(b.ran).toEqual(['after']);
    expect(await store.list()).toHaveLength(0); // consumed
  });

  it('resumes an overdue timer immediately (deadline elapsed while down)', async () => {
    const store = new InMemorySuspendedRunStore();
    // `timerDuration: '1'`, not the retired `timeoutMs: 1` (#4158) — a bare
    // numeric string is milliseconds, so this is the same 1ms deadline.
    const config = { eventType: 'timer', timerDuration: '1' };

    const a = bootEngine(store, ctxNoJob(), config); // degraded: no job service
    const paused = await a.engine.execute('wait_flow');
    expect(paused.status).toBe('paused');
    await new Promise((r) => setTimeout(r, 10)); // let the 1ms deadline lapse

    const boot2 = fakeJobCtx();
    const b = bootEngine(store, boot2.ctx, config);
    const rearmed = await rearmSuspendedWaitTimers(b.engine, store, undefined, silentLogger());
    expect(rearmed).toBe(1);
    expect(b.ran).toEqual(['after']); // resumed inline, no job needed
    expect(boot2.scheduled).toHaveLength(0);
  });

  it('skips non-timer pauses (signal waits have no persisted deadline)', async () => {
    const store = new InMemorySuspendedRunStore();
    const config = { eventType: 'signal', signalName: 'contract.renewed' };

    const a = bootEngine(store, ctxNoJob(), config);
    await a.engine.execute('wait_flow');

    const boot2 = fakeJobCtx();
    const b = bootEngine(store, boot2.ctx, config);
    const job = boot2.ctx.getService('job') as IJobService;
    const rearmed = await rearmSuspendedWaitTimers(b.engine, store, job, silentLogger());
    expect(rearmed).toBe(0);
    expect(boot2.scheduled).toHaveLength(0);
    expect(await store.list()).toHaveLength(1); // still suspended, untouched
  });

  it('leaves a future timer suspended (with a warning) when no job service exists', async () => {
    const store = new InMemorySuspendedRunStore();
    const config = { eventType: 'timer', timerDuration: 'PT2H' };

    const a = bootEngine(store, ctxNoJob(), config);
    await a.engine.execute('wait_flow');

    const b = bootEngine(store, ctxNoJob(), config);
    const rearmed = await rearmSuspendedWaitTimers(b.engine, store, undefined, silentLogger());
    expect(rearmed).toBe(0);
    expect(b.ran).toEqual([]);
    expect(await store.list()).toHaveLength(1); // resumable externally later
  });
});

/**
 * A timed wait ends when its time comes: the timer's own wake continues the run,
 * an operator may continue it before, and whoever may resume it may once the
 * time has come. A refused resume consumes nothing.
 */
describe('a timed wait ends when its time comes', () => {
  /** What a door sends for a caller who is no operator. */
  const callerSignal = (): ResumeSignal => ({ [RESUME_OPERATOR_ADMISSION]: async () => false });
  const TIMER = { eventType: 'timer', timerDuration: 'PT1H' };
  const store = () => new InMemorySuspendedRunStore();

  /** One process over `durable`: its engine, what ran behind the wait, and the jobs armed. */
  function boot(durable: InMemorySuspendedRunStore, job: 'fake' | 'throws' | 'none' = 'fake', waitConfig: Record<string, unknown> = TIMER) {
    const ran: string[] = [];
    const engine = new AutomationEngine(silentLogger(), durable);
    engine.registerNodeExecutor(markerExecutor(ran));
    const made = fakeJobCtx({ scheduleThrows: job === 'throws' });
    registerWaitNode(engine, job === 'none' ? ctxNoJob() : made.ctx);
    engine.registerFlow('wait_flow', waitFlow(waitConfig));
    return { engine, ran, scheduled: made.scheduled, job: made.ctx.getService('job') as IJobService };
  }
  const refusal = async (engine: AutomationEngine, runId: string, signal?: ResumeSignal) => {
    const refused = await engine.resume(runId, signal);
    expect(refused).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
    expect(await engine.hasSuspendedRun(runId)).toBe(true);
    return refused.error!;
  };

  it.each(['fake', 'throws', 'none'] as const)('before its time a caller is refused and told when it ends (job service: %s)', async (job) => {
    const { engine, ran } = boot(store(), job);
    const { runId } = await engine.execute('wait_flow');
    for (const signal of [undefined, callerSignal(), { output: { done: true } }, { branchLabel: 'next' }, { variables: {} }]) {
      expect(await refusal(engine, runId!, signal)).toMatch(/waits at step 'pause' until \d{4}-\d\d-\d\dT[\d:.]+Z/);
    }
    expect(ran).toEqual([]);

    // The refusals took nothing: an operator continues the same run.
    expect((await engine.resume(runId!, operatorSignal())).success).toBe(true);
    expect(ran).toEqual(['after']);
  });

  it('the timer’s own wake continues the run after a refused resume', async () => {
    const { engine, ran, scheduled } = boot(store());
    const { runId } = await engine.execute('wait_flow');
    await refusal(engine, runId!, callerSignal());

    await scheduled[0].handler({ jobId: scheduled[0].name });
    expect(ran).toEqual(['after']);
    expect(await engine.hasSuspendedRun(runId!)).toBe(false);
  });

  it('a signal cannot say it is the wake: not by the pause’s correlation, not by a name', async () => {
    const { engine, scheduled } = boot(store());
    const { runId } = await engine.execute('wait_flow');
    for (const forged of [
      { correlation: scheduled[0].name },
      { timerWake: true, engineBuilt: true, 'objectstack.automation.resume.timerWake': true, 'objectstack.automation.resume.operatorAdmission': true },
      { [Symbol('objectstack.automation.resume.timerWake')]: true },
      { [Symbol.for('objectstack.automation.resume.timerWake')]: true },
    ]) await refusal(engine, runId!, forged as ResumeSignal);
  });

  it('the wake of one wait takes no later one', async () => {
    const { engine, ran, scheduled } = boot(store());
    const flow = waitFlow(TIMER);
    flow.nodes.splice(2, 0, { id: 'second', type: 'wait', label: 'Second', waitEventConfig: TIMER } as never);
    flow.edges.splice(1, 1, { id: 'e2', source: 'pause', target: 'second' }, { id: 'e2b', source: 'second', target: 'after' });
    engine.registerFlow('wait_flow', flow);
    const { runId } = await engine.execute('wait_flow');
    const [first] = scheduled;
    await first.handler({ jobId: first.name });
    expect(engine.listSuspendedRuns()[0]).toMatchObject({ nodeId: 'second' });

    await first.handler({ jobId: first.name });
    expect(engine.listSuspendedRuns()[0], 'the first timer’s late second shot').toMatchObject({ nodeId: 'second' });
    expect(ran).toEqual([]);

    await scheduled[1].handler({ jobId: scheduled[1].name });
    expect(ran).toEqual(['after']);
    expect(await engine.hasSuspendedRun(runId!)).toBe(false);
  });

  it('once its time has come, whoever may resume the run may continue it', async () => {
    const { engine, ran } = boot(store(), 'none', { eventType: 'timer', timerDuration: '30' });
    const { runId } = await engine.execute('wait_flow');
    await refusal(engine, runId!, callerSignal());
    await new Promise((r) => setTimeout(r, 40));
    expect((await engine.resume(runId!, callerSignal())).success).toBe(true);
    expect(ran).toEqual(['after']);
  });

  it('after a restart the wait is still timed, and the re-armed timer wakes the run', async () => {
    const durable = store();
    const { runId } = await boot(durable).engine.execute('wait_flow');

    const second = boot(durable);
    await refusal(second.engine, runId!, callerSignal());
    expect(await rearmSuspendedWaitTimers(second.engine, durable, second.job, silentLogger())).toBe(1);
    await refusal(second.engine, runId!, callerSignal());
    await second.scheduled[0].handler({ jobId: second.scheduled[0].name });
    expect(second.ran).toEqual(['after']);
  });

  it('a wait no job was armed for is armed by the next start that has a job service, and wakes', async () => {
    const durable = store();
    const { runId } = await boot(durable, 'none').engine.execute('wait_flow');

    const second = boot(durable);
    expect(await rearmSuspendedWaitTimers(second.engine, durable, second.job, silentLogger())).toBe(1);
    await refusal(second.engine, runId!, callerSignal());
    await second.scheduled[0].handler({ jobId: second.scheduled[0].name });
    expect(second.ran).toEqual(['after']);
  });

  it('a start after the time has passed continues the run itself, with no job service at all', async () => {
    const durable = store();
    const config = { eventType: 'timer', timerDuration: '20' };
    await boot(durable, 'none', config).engine.execute('wait_flow');
    await new Promise((r) => setTimeout(r, 30));

    const second = boot(durable, 'none', config);
    expect(await rearmSuspendedWaitTimers(second.engine, durable, undefined, silentLogger())).toBe(1);
    expect(second.ran).toEqual(['after']);
  });

  it('after a restart with no job service an operator continues the run', async () => {
    const durable = store();
    const { runId } = await boot(durable).engine.execute('wait_flow');

    const second = boot(durable, 'none');
    expect(await rearmSuspendedWaitTimers(second.engine, durable, undefined, silentLogger())).toBe(0);
    await refusal(second.engine, runId!, callerSignal());
    expect((await second.engine.resume(runId!, operatorSignal())).success).toBe(true);
    expect(second.ran).toEqual(['after']);
  });

  it('a run waiting inside a called run is judged at its own step, through either run', async () => {
    const { engine, ran, scheduled } = boot(store());
    registerSubflowNode(engine, ctxNoJob());
    engine.registerFlow('parent', {
      name: 'parent', label: 'Parent', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'wait_flow' } },
        { id: 'last', type: 'mark', label: 'Last' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'p1', source: 'start', target: 'call' },
        { id: 'p2', source: 'call', target: 'last' },
        { id: 'p3', source: 'last', target: 'end' },
      ],
    } as never);
    const { runId } = await engine.execute('parent');
    const child = engine.listSuspendedRuns().find((run) => run.flowName === 'wait_flow')!;

    for (const id of [runId!, child.runId]) {
      expect(await refusal(engine, id, callerSignal())).toContain("waits at step 'pause' until ");
    }
    await scheduled[0].handler({ jobId: scheduled[0].name });
    expect(ran).toEqual(['after', 'last']);
    expect(engine.listSuspendedRuns()).toEqual([]);

    // An operator's word reaches the called run too.
    const again = await engine.execute('parent');
    expect((await engine.resume(again.runId!, operatorSignal())).success).toBe(true);
    expect(ran).toEqual(['after', 'last', 'after', 'last']);
  });

  it('a signal wait is continued as before, also under a signal named like a timer', async () => {
    for (const signalName of ['contract.renewed', 'timer:pause']) {
      const { engine, ran } = boot(store(), 'fake', { eventType: 'signal', signalName });
      const { runId } = await engine.execute('wait_flow');
      expect((await engine.resume(runId!, callerSignal())).success).toBe(true);
      expect(ran).toEqual(['after']);
    }
  });
});
