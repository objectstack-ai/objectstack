// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import chalk from 'chalk';
import { LiteKernel, ObjectLogger, type Plugin, type PluginContext } from '@objectstack/core';
import { runActionGovernanceInventory } from '@objectstack/objectql';
import { AutomationServicePlugin } from '@objectstack/service-automation';
import { SCHEDULED_WORK_DISABLED_REASON, SCHEDULED_WORK_ENV, scheduledWorkUnrecognizedReason } from '@objectstack/types';
import {
  printBootDiagnostics,
  printServerReady,
  type AutomationReadySummary,
  type ServerReadyOptions,
} from './format.js';
import { BootLogCapture, isVerboseBootLevel } from './boot-log-capture.js';
import { collectAutomationSummary } from '../commands/serve.js';

// Pay the first load of what `serve.ts` reaches through dynamic `import()`s at
// MODULE LOAD, outside any clocked case (`pnpm check:test-source-alias`).
import '@objectstack/metadata-protocol';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/rest';
import '@objectstack/service-settings';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
// The source under test reaches these by dynamic import; paid here, at collection, not
// inside a case's clock.
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';

/**
 * #22073 — one boot line per warning class, and each warning printed once.
 *
 * ## What the boot looked like
 *
 * Measured on hotcrm (17.7.0): an app with eight package-authored scheduled
 * flows, on a deployment with scheduled work off (the default), printed the
 * same ~600-character paragraph SIXTEEN times — once per flow in the banner's
 * `Flows:` list, and once per flow again in *Boot diagnostics*, which replays
 * `@objectstack/service-automation`'s own `kernel:bootstrapped` audit warning
 * for the same flows. Sixteen of a 66-line boot, burying the five real
 * warnings beside them.
 *
 * ## The pins (triage ruling on #22073)
 *
 *   - an app with eight scheduled flows prints ONE schedule line;
 *   - no warning appears twice — banner list OR Boot diagnostics, not both;
 *   - (the loopback OAuth line is `@objectstack/plugin-auth`'s, pinned in
 *     its own `mcp-oauth-plaintext-notice.test.ts`).
 *
 * ## Why one leg boots the REAL producer
 *
 * The print-once rule works by the banner naming the logger records it
 * restated, so it is only as good as its agreement with the wording
 * `@objectstack/service-automation` actually emits. A formatter test fed
 * hand-written records would stay green through a reworded producer while
 * the boot doubled again. So the first describe block boots the real
 * `AutomationServicePlugin` on a `LiteKernel`, captures its stdout through the
 * same `BootLogCapture` `serve` uses, reads the summary through the same
 * `collectAutomationSummary`, and holds both pins against ONE transcript. The
 * formatter legs after it cover the shapes a real boot does not reach cheaply.
 *
 * ## #22160 — the dev-mode noise budget, the printer's half
 *
 * A blank project carrying the Build-with-Claude-Code tutorial's files as they
 * stood on `main` 7d7943dd booted (`os dev --ui --fresh`) with three WARN
 * records under *Boot diagnostics*, one of which needs the author: its
 * `resolve_ticket` action was `type: 'script'` with a `target` nothing
 * registers — a button wired to nothing. It looked exactly like the other
 * two, and one of those carried a ten-frame knex stack. (The tutorial has
 * since made Resolve a declarative update; a script action whose handler
 * never registers is still what this record names.)
 * The pins (the seat's scope cut on #22160):
 *
 *   - a record carrying a stack prints WITHOUT it at the default level, and
 *     WITH it at `--log-level debug`, where the boot streams live;
 *   - the dead-button class prints once, highlighted, with its fix line, and
 *     the header counts it apart from the informational records;
 *   - #22073's class pins above stay green.
 * The level each OTHER line is logged at belongs to its producer and is not
 * pinned here; nor is any informational count a sibling lane can move.
 *
 * ⚠️ The `@objectstack/*` package imports resolve to their built `dist` (all
 * are already in `KNOWN_UNALIASED_TEST_IMPORTS['@objectstack/cli']`;
 * `turbo.json` builds dependencies before `@objectstack/cli#test`).
 */

/** Eight names, none a substring of another, so a per-name line count is exact. */
const SCHEDULED_FLOWS = [
  'digest_daily',
  'reminder_weekly',
  'cleanup_nightly',
  'renewal_check',
  'sla_monitor',
  'invoice_sweep',
  'backup_ping',
  'quota_reset',
];

/** The deployment-policy reason's SECOND sentence — the long explanation. */
const LONG_EXPLANATION = 'This is not a binding failure';

const BASE: ServerReadyOptions = {
  externalBaseOrigin: 'http://localhost:3000',
  httpServer: 'composed',
  isDev: true,
  pluginCount: 3,
};

let transcript: string[];
/** The same lines with their SGR kept — for the pins that read a line's color. */
let rawTranscript: string[];
let errSpy: ReturnType<typeof vi.spyOn>;

/** Strip SGR so assertions hold whether or not chalk colors this run. */
const plain = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

const linesWith = (needle: string) => transcript.filter((line) => line.includes(needle));
const rawLinesWith = (needle: string) => rawTranscript.filter((line) => plain(line).includes(needle));

beforeEach(() => {
  transcript = [];
  rawTranscript = [];
  errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    for (const line of plain(args.join(' ')).split('\n')) transcript.push(line);
    rawTranscript.push(...args.join(' ').split('\n'));
  });
});

afterEach(() => {
  errSpy.mockRestore();
});

/** A package-authored `schedule` flow — the shape every hotcrm flow had. */
const scheduleFlow = (name: string) => ({
  name,
  label: name,
  type: 'schedule',
  runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { schedule: '0 8 * * *' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
});

/**
 * The one `objectql` seam the automation plugin's boot pull reads — the same
 * stand-in `@objectstack/service-automation`'s own plugin-path tests use, so
 * the flows register on the real `start()` path.
 */
function fakeObjectqlPlugin(flows: unknown[]): Plugin {
  return {
    name: 'fake-objectql',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      (ctx as unknown as { registerService(n: string, s: unknown): void }).registerService('objectql', {
        registry: {
          listItems: (type: string) => (type === 'flow' ? flows : []),
          getObject: () => undefined,
        },
      });
    },
  };
}

describe('a real automation boot with eight scheduled flows and scheduled work off', () => {
  let priorSwitch: string | undefined;
  beforeEach(() => {
    priorSwitch = process.env[SCHEDULED_WORK_ENV];
    process.env[SCHEDULED_WORK_ENV] = 'false';
  });
  afterEach(() => {
    if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
  });

  /**
   * Boot under a capture of stdout exactly as `serve`'s boot-quiet window
   * does, then print the real banner from the real engine.
   */
  async function bootAndPrintBanner(): Promise<{ captured: string[] }> {
    const capture = new BootLogCapture();
    const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, encoding?: unknown) => {
      capture.write(chunk as string | Uint8Array, typeof encoding === 'string' ? encoding : undefined);
      return true;
    }) as never);
    const kernel = new LiteKernel();
    kernel.use(fakeObjectqlPlugin(SCHEDULED_FLOWS.map(scheduleFlow)));
    kernel.use(new AutomationServicePlugin());
    try {
      await kernel.bootstrap();
    } finally {
      outSpy.mockRestore();
    }
    try {
      const captured = capture.diagnostics();
      printServerReady({
        ...BASE,
        automation: collectAutomationSummary(kernel, SCHEDULED_FLOWS.length),
        bootDiagnostics: { lines: captured, dropped: capture.droppedCount },
      });
      return { captured };
    } finally {
      await kernel.shutdown();
    }
  }

  it('prints ONE schedule line, naming all eight flows', async () => {
    const { captured } = await bootAndPrintBanner();

    // The premise, asserted first: the producer really warned once per flow
    // into the capture — without it the print-once assertion below is vacuous.
    for (const name of SCHEDULED_FLOWS) {
      expect(
        captured.filter((record) => record.includes(`'${name}'`) && record.includes('NOT bound')),
        `the automation plugin emitted no bootstrap warning for '${name}'`,
      ).toHaveLength(1);
    }

    const scheduleLines = linesWith("a 'schedule' trigger");
    expect(scheduleLines, transcript.join('\n')).toHaveLength(1);
    expect(scheduleLines[0]).toContain('8 flows declare');
    expect(scheduleLines[0]).toContain('NOT bound');
    for (const name of SCHEDULED_FLOWS) expect(scheduleLines[0]).toContain(name);
    // The class's short text is the reason's first sentence — cause and switch.
    expect(scheduleLines[0]).toContain('disabled by deployment policy');
    expect(scheduleLines[0]).toContain(SCHEDULED_WORK_ENV);
    // [#22255] Information, not a warning — and asserted against the REAL
    // producer's recorded reason, so the printer's identity with it is pinned
    // here: a reworded producer turns this line back into a `⚠`.
    expect(scheduleLines[0]).toMatch(/^ {2}ℹ 8 flows declare /);
  });

  it('prints no warning twice — every flow named on exactly one line', async () => {
    await bootAndPrintBanner();

    for (const name of SCHEDULED_FLOWS) {
      expect(linesWith(name), `'${name}' is named on more than one line:\n${transcript.join('\n')}`).toHaveLength(1);
    }
    // The long explanation is not on the default-level screen at all; it is
    // what `--log-level debug` streams (the producer's own per-flow line).
    expect(linesWith(LONG_EXPLANATION)).toEqual([]);
  });
});

/** The audit entries the engine reports for flows refused by deployment policy. */
const policyRefused = (names: string[], triggerType = 'schedule'): AutomationReadySummary['unbound'] =>
  names.map((flowName) => ({ flowName, triggerType, reason: SCHEDULED_WORK_DISABLED_REASON }));

const summary = (over: Partial<AutomationReadySummary>): AutomationReadySummary => ({
  enabled: true,
  declaredFlowCount: 0,
  refusedCount: 0,
  flowCount: 10,
  boundCount: 0,
  triggerTypes: ['schedule', 'record_change'],
  unbound: [],
  unknownObject: [],
  shadowed: [],
  draftCount: 0,
  ...over,
});

/**
 * One captured record as `ObjectLogger`'s pretty format renders it — the shape
 * `BootLogCapture` retains (the real-boot block above reads the real one).
 */
const record = (message: string) => `2026-10-07T13:47:40.255Z WARN ${message}`;

/** `@objectstack/service-automation`'s bootstrap audit line for one flow. */
const auditRecord = (name: string, triggerType = 'schedule', reason = SCHEDULED_WORK_DISABLED_REASON) =>
  record(`[Automation] flow '${name}' declares a '${triggerType}' trigger but is NOT bound — it will never auto-launch. ${reason}`);

describe('one line per warning class (formatter)', () => {
  it('keeps distinct (trigger type, reason) classes on distinct lines, in first-seen order', () => {
    const missingTrigger =
      "no 'schedule' trigger is registered — add requires: ['triggers'] (record_change/schedule/time_relative/api ship in @objectstack/trigger-*)";
    const bindingFailed = "trigger 'record_change' is registered but binding failed — see earlier warnings";
    printServerReady({
      ...BASE,
      automation: summary({
        unbound: [
          ...policyRefused(['a_flow', 'b_flow']),
          { flowName: 'c_flow', triggerType: 'schedule', reason: missingTrigger },
          { flowName: 'd_flow', triggerType: 'record_change', reason: bindingFailed },
          ...policyRefused(['e_flow'], 'time_relative'),
        ],
      }),
    });

    const classLines = linesWith('NOT bound');
    expect(classLines).toHaveLength(4);
    expect(classLines[0]).toContain("2 flows declare a 'schedule' trigger but are NOT bound — disabled by deployment policy");
    expect(classLines[0]).toMatch(/: a_flow, b_flow$/);
    // A one-sentence reason comes back whole — its remedy included.
    expect(classLines[1]).toBe(`  ⚠ 1 flow declares a 'schedule' trigger but is NOT bound — ${missingTrigger}: c_flow`);
    expect(classLines[2]).toBe(`  ⚠ 1 flow declares a 'record_change' trigger but is NOT bound — ${bindingFailed}: d_flow`);
    // Same reason, different trigger type ⇒ its own class.
    expect(classLines[3]).toContain("1 flow declares a 'time_relative' trigger but is NOT bound — disabled by deployment policy");
  });

  it('cuts a long reason to its first sentence, and says where the rest prints', () => {
    printServerReady({ ...BASE, automation: summary({ unbound: policyRefused(['a_flow']) }) });

    const firstSentence = SCHEDULED_WORK_DISABLED_REASON.slice(0, SCHEDULED_WORK_DISABLED_REASON.indexOf('. This'));
    expect(linesWith('NOT bound')).toEqual([
      `  ℹ 1 flow declares a 'schedule' trigger but is NOT bound — ${firstSentence}: a_flow`,
    ]);
    expect(linesWith(LONG_EXPLANATION)).toEqual([]);
    expect(linesWith('--log-level debug')).toHaveLength(1);
  });

  it('prints no shortening hint when every reason is already one sentence', () => {
    printServerReady({
      ...BASE,
      automation: summary({
        unbound: [{ flowName: 'a_flow', triggerType: 'api', reason: "no 'api' trigger is registered — add requires: ['triggers']" }],
      }),
    });
    expect(linesWith('NOT bound')).toHaveLength(1);
    expect(linesWith('--log-level debug')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// #22255 — the deployment-policy class is information
// ---------------------------------------------------------------------------

/**
 * Flows left unbound because the deployment switched scheduled work off are an
 * expected degradation, so their class line
 * prints dim under `ℹ` (the maintainer's direction on #22160, 「预期中的降级记
 * info」). Every other unbound reason is the author's to fix and keeps its
 * yellow `⚠`. Only the glyph and color move: the text, the order and the
 * records the banner hands back to Boot diagnostics are #22073's, unchanged.
 */
describe('the deployment-policy class prints as information (#22255, formatter)', () => {
  const missingTrigger =
    "no 'schedule' trigger is registered — add requires: ['triggers'] (record_change/schedule/time_relative/api ship in @objectstack/trigger-*)";
  const bindingFailed = "trigger 'schedule' is registered but binding failed — see earlier warnings";
  const firstSentence = SCHEDULED_WORK_DISABLED_REASON.slice(0, SCHEDULED_WORK_DISABLED_REASON.indexOf('. This'));
  /** chalk's opening SGR for `dim` and for `yellow`. */
  const DIM = '\u001b[2m';
  const YELLOW = '\u001b[33m';

  /** Print with color on whatever this run's stderr is: the color split is half the pin. */
  function printColored(opts: ServerReadyOptions): void {
    const prior = chalk.level;
    chalk.level = 1;
    try {
      printServerReady(opts);
    } finally {
      chalk.level = prior;
    }
  }

  it('prints the policy class dim under ℹ with its flows and first sentence; a missing trigger and a binding failure keep a yellow ⚠', () => {
    printColored({
      ...BASE,
      automation: summary({
        unbound: [
          ...policyRefused(['a_flow', 'b_flow']),
          { flowName: 'c_flow', triggerType: 'schedule', reason: missingTrigger },
          { flowName: 'd_flow', triggerType: 'schedule', reason: bindingFailed },
        ],
      }),
    });

    expect(linesWith('NOT bound')).toEqual([
      `  ℹ 2 flows declare a 'schedule' trigger but are NOT bound — ${firstSentence}: a_flow, b_flow`,
      `  ⚠ 1 flow declares a 'schedule' trigger but is NOT bound — ${missingTrigger}: c_flow`,
      `  ⚠ 1 flow declares a 'schedule' trigger but is NOT bound — ${bindingFailed}: d_flow`,
    ]);
    const [policy, missing, failed] = rawLinesWith('NOT bound');
    expect(policy.startsWith(DIM), JSON.stringify(policy)).toBe(true);
    expect(policy).not.toContain(YELLOW);
    expect(missing.startsWith(YELLOW), JSON.stringify(missing)).toBe(true);
    expect(failed.startsWith(YELLOW), JSON.stringify(failed)).toBe(true);
  });

  it('⛔ judges the class by identity with the producer, never by its words — a reason that only quotes the policy keeps ⚠', () => {
    const quoting = [
      // A binding failure whose text carries the policy's first sentence.
      `trigger 'schedule' is registered but binding failed — ${firstSentence}`,
      // The whole policy sentence inside a longer record — the shape the
      // schedule trigger's own refusal log takes.
      `[ScheduleTrigger] flow 'q1_flow' is not armed: ${SCHEDULED_WORK_DISABLED_REASON}`,
      // The first sentence alone, as a reworded producer could leave it.
      firstSentence,
      // Off because the switch holds a value nobody recognizes: not a choice.
      scheduledWorkUnrecognizedReason('ture'),
    ];
    printColored({
      ...BASE,
      automation: summary({
        unbound: quoting.map((reason, i) => ({ flowName: `q${i}_flow`, triggerType: 'schedule', reason })),
      }),
    });

    const lines = linesWith('NOT bound');
    expect(lines, transcript.join('\n')).toHaveLength(quoting.length);
    for (const line of lines) expect(line).toMatch(/^ {2}⚠ /);
    for (const line of rawLinesWith('NOT bound')) expect(line.startsWith(YELLOW), JSON.stringify(line)).toBe(true);
  });

  it('hands back the same restated records under either glyph — each flow is named once, and Boot diagnostics prints nothing', () => {
    printServerReady({
      ...BASE,
      automation: summary({
        unbound: [
          ...policyRefused(['a_flow']),
          { flowName: 'b_flow', triggerType: 'schedule', reason: missingTrigger },
          { flowName: 'c_flow', triggerType: 'schedule', reason: bindingFailed },
        ],
      }),
      bootDiagnostics: {
        lines: [
          auditRecord('a_flow'),
          auditRecord('b_flow', 'schedule', missingTrigger),
          auditRecord('c_flow', 'schedule', bindingFailed),
        ],
      },
    });

    for (const name of ['a_flow', 'b_flow', 'c_flow']) {
      expect(linesWith(name), transcript.join('\n')).toHaveLength(1);
    }
    expect(linesWith('Boot diagnostics')).toEqual([]);
  });
});

describe('print-once: Boot diagnostics withholds what the banner restated (formatter)', () => {
  // A boot warning no banner section restates. Shaped as the runtime-assets
  // plugin's branding warning (`describeUnservedBrandingAssets` in
  // `console.ts`, #22071) renders it — the first new boot warning to land
  // beside this rule, which must keep it single.
  const unrelated = record(
    "Branding asset not served: app 'crm' (branding.logo, branding.favicon) → /runtime/assets/icon.svg, but " +
      'the directory searched, /srv/app/assets (the cwd/assets default, since OS_RUNTIME_ASSETS_DIR is unset), ' +
      'does not exist, so /runtime/assets/ is not mounted this run; the console will draw a broken image. To fix, ' +
      'put icon.svg in that directory and restart, or set OS_RUNTIME_ASSETS_DIR to the directory that holds it.',
  );

  it('replays every other record exactly once, and counts the withheld ones', () => {
    const names = ['a_flow', 'b_flow', 'c_flow'];
    printServerReady({
      ...BASE,
      automation: summary({ unbound: policyRefused(names) }),
      bootDiagnostics: { lines: [...names.map((n) => auditRecord(n)), unrelated] },
    });

    for (const name of names) expect(linesWith(name), transcript.join('\n')).toHaveLength(1);
    // A boot warning no banner section restates — the branding warning #22071
    // added included — prints once, in Boot diagnostics: neither doubled nor
    // dropped.
    expect(linesWith('Branding asset not served')).toHaveLength(1);
    expect(linesWith('/runtime/assets/icon.svg')).toHaveLength(1);
    // [#22160] Nothing here is in an actionable class, so the header counts
    // one informational record under an `ℹ`; the withheld count is unchanged.
    expect(linesWith('Boot diagnostics')).toEqual([
      '  ℹ Boot diagnostics — 1 informational (3 more already listed above):',
    ]);
  });

  it('prints no Boot diagnostics block when the banner restated every record', () => {
    printServerReady({
      ...BASE,
      automation: summary({ unbound: policyRefused(['a_flow']) }),
      bootDiagnostics: { lines: [auditRecord('a_flow')] },
    });
    expect(linesWith('Boot diagnostics')).toEqual([]);
    expect(linesWith('a_flow')).toHaveLength(1);
  });

  it('withholds a JSON-format record too', () => {
    const json = JSON.stringify({
      time: '2026-10-07T13:47:40.255Z',
      level: 'warn',
      msg: `[Automation] flow 'a_flow' declares a 'schedule' trigger but is NOT bound — it will never auto-launch. ${SCHEDULED_WORK_DISABLED_REASON}`,
    });
    printServerReady({
      ...BASE,
      automation: summary({ unbound: policyRefused(['a_flow']) }),
      bootDiagnostics: { lines: [json, unrelated] },
    });
    expect(linesWith('a_flow')).toHaveLength(1);
  });

  it('⛔ never withholds a record the banner did NOT restate — a flow it does not list stays', () => {
    printServerReady({
      ...BASE,
      automation: summary({ unbound: policyRefused(['a_flow']) }),
      // b_flow's record without a banner line naming it: printed, not dropped.
      bootDiagnostics: { lines: [auditRecord('a_flow'), auditRecord('b_flow')] },
    });
    expect(linesWith('b_flow')).toHaveLength(1);
    expect(linesWith('b_flow')[0]).toContain("[Automation] flow 'b_flow'");
  });

  it('withholds the shadowed-flow restatement, and keeps the pull-time collision record that explains it', () => {
    const restatement = record(
      "[Automation] flow 'dup_flow' is claimed by 2 definitions — package 'crm' is ARMED and a runtime-authored " +
        'row (sys_metadata) is shadowed (see the flow name collision warning for the rule that armed it). ' +
        'Only the armed definition dispatches.',
    );
    const collision = record(
      "[Automation] Flow name collision: 'dup_flow' is claimed by 2 definitions (package 'crm', a runtime-authored " +
        "row (sys_metadata)); arming package 'crm' because a managed package's flow is sealed (ADR-0126 §2), and " +
        'shadowing 1 other definition(s). Only the armed definition dispatches. To change what runs, declare it ' +
        "as an override in 'crm.custom' (overrides: { package: 'crm', basedOn }), or save it under a new name.",
    );
    printServerReady({
      ...BASE,
      automation: summary({
        shadowed: [{ flowName: 'dup_flow', armed: { source: 'package', packageId: 'crm' }, shadowedCount: 1 }],
      }),
      bootDiagnostics: { lines: [collision, restatement] },
    });
    expect(linesWith('is ARMED')).toHaveLength(1); // the banner's line
    expect(linesWith('Flow name collision')).toHaveLength(1);
    expect(linesWith('Boot diagnostics')).toEqual([
      '  ℹ Boot diagnostics — 1 informational (1 more already listed above):',
    ]);
  });

  it('with no banner (the failed-boot path) replays every record', () => {
    printBootDiagnostics({ lines: [auditRecord('a_flow'), unrelated] });
    expect(linesWith('a_flow')).toHaveLength(1);
    expect(linesWith('Boot diagnostics')).toEqual(['  ℹ Boot diagnostics — 2 informational:']);
  });
});

// ---------------------------------------------------------------------------
// #22160 — the dev-mode noise budget
// ---------------------------------------------------------------------------

/**
 * A ticket object as the inventory reads it, with a Resolve action that is
 * `type: 'script'` with a `target` and no `body`, and no handler registered —
 * the dead button the measured boot carried.
 */
const DEAD_BUTTON_TICKET = {
  name: 'support_desk_ticket',
  actions: [{ name: 'resolve_ticket', label: 'Resolve', type: 'script', target: 'resolveTicket' }],
};
const DEAD_BUTTON = 'support_desk_ticket:resolve_ticket';
const DEAD_BUTTON_CLASS = 'declared script actions with NO handler';

/** Route stdout into `capture` for the length of `fn`, exactly as `serve`'s boot-quiet window does. */
async function underQuietWindow(capture: BootLogCapture, fn: () => Promise<unknown> | unknown): Promise<void> {
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, encoding?: unknown) => {
    capture.write(chunk as string | Uint8Array, typeof encoding === 'string' ? encoding : undefined);
    return true;
  }) as never);
  try {
    await fn();
  } finally {
    outSpy.mockRestore();
  }
}

/**
 * A failed insert, logged the way the engine's write doors log one: `warn`
 * with `{ object, error: { message, stack } }` (`writeFailureLogMeta` in
 * `@objectstack/objectql`'s engine), from a REAL thrown error, so the stack
 * is V8's own frames.
 */
function logFailedInsert(logger: ObjectLogger): void {
  const err = new Error('UNIQUE constraint failed: sys_migration.id [statement and bound values redacted]');
  logger.warn('Insert operation failed', { object: 'sys_migration', error: { message: err.message, stack: err.stack } });
}

/** A V8 frame as it reads inside a JSON-escaped `stack`. */
const ESCAPED_FRAME = /\\n\s+at /;

describe('the noise budget over real producers (#22160)', () => {
  /**
   * One boot's worth of boot-phase records through the REAL `ObjectLogger`
   * and `BootLogCapture`: an expected degradation, the REAL
   * `@objectstack/objectql` action inventory over that ticket, and a
   * failed insert carrying a stack. Returns the captured records and the
   * inventory's own message, read off the producer as it logged it.
   */
  async function boot(format: 'pretty' | 'text' | 'json'): Promise<{ captured: string[]; inventoryMessage: string }> {
    const capture = new BootLogCapture();
    const logger = new ObjectLogger({ level: 'warn', format });
    const messages: string[] = [];
    const inventoryLogger = {
      warn: (message: string, meta?: Record<string, unknown>) => {
        messages.push(message);
        logger.warn(message, meta);
      },
    };
    await underQuietWindow(capture, async () => {
      logger.warn('[Analytics] No admitObjectRead configured at init — the bridge resolves per query');
      await runActionGovernanceInventory({ registered: [], objects: [DEAD_BUTTON_TICKET], logger: inventoryLogger });
      logFailedInsert(logger);
    });
    const captured = capture.diagnostics();
    printBootDiagnostics({ lines: captured, dropped: capture.droppedCount });
    expect(messages, 'the real inventory logged nothing for the ticket').toHaveLength(1);
    return { captured, inventoryMessage: messages[0] };
  }

  it.each(['pretty', 'text', 'json'] as const)(
    '%s: the dead button prints once, first, highlighted, with the producer\'s own fix, counted apart',
    async (format) => {
      const { captured, inventoryMessage } = await boot(format);

      // The premise: the producer's record reached the capture, naming the action.
      expect(captured.filter((record) => record.includes(DEAD_BUTTON)), captured.join('\n')).toHaveLength(1);

      const highlighted = linesWith(DEAD_BUTTON_CLASS);
      expect(highlighted, transcript.join('\n')).toHaveLength(1);
      expect(linesWith(DEAD_BUTTON)).toEqual(highlighted);
      // Highlighted: its own glyph line, the statement with its subject.
      expect(highlighted[0]).toMatch(/^ {4}⚠ \[action-governance\] declared script actions with NO handler/);
      expect(highlighted[0].endsWith(`: ${DEAD_BUTTON}`)).toBe(true);
      // The fix is the producer's own sentence after its `; `, on the next line.
      const at = transcript.indexOf(highlighted[0]);
      expect(transcript[at + 1]).toBe(`      fix: ${inventoryMessage.slice(inventoryMessage.indexOf('; ') + 2)}`);
      // First: above every informational record.
      expect(at).toBeLessThan(transcript.findIndex((line) => line.includes('[Analytics]')));
      expect(at).toBeLessThan(transcript.findIndex((line) => line.includes('Insert operation failed')));
      // Counted apart.
      const header = linesWith('Boot diagnostics');
      expect(header).toHaveLength(1);
      expect(header[0]).toContain('1 needs your attention · 2 informational');
      expect(header[0]).toMatch(/^ {2}⚠ /);
    },
  );

  it('withholds a record\'s stack at the default level, keeps its message, and says where the stack is', async () => {
    const { captured } = await boot('pretty');

    // The premise: the captured record really carries the stack, JSON-escaped.
    const failed = captured.filter((record) => record.includes('Insert operation failed'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toContain('"stack":"Error: UNIQUE constraint failed');
    expect(failed[0]).toMatch(ESCAPED_FRAME);

    const printed = linesWith('Insert operation failed');
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain('"object":"sys_migration"');
    expect(printed[0]).toContain('"error":{"message":"UNIQUE constraint failed: sys_migration.id');
    expect(printed[0]).not.toContain('"stack"');
    expect(transcript.join('\n')).not.toMatch(ESCAPED_FRAME);

    const hint = linesWith('stack trace');
    expect(hint).toHaveLength(1);
    expect(hint[0]).toContain('1 stack trace');
    expect(hint[0]).toContain('--log-level debug');
  });

  it('at --log-level debug the same record reaches the terminal live, stack included', () => {
    // `serve` never opens the quiet window at a verbose level, so nothing is
    // captured or replayed: the record goes out exactly as the logger renders it.
    expect(isVerboseBootLevel('debug')).toBe(true);
    const written: string[] = [];
    const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    }) as never);
    try {
      logFailedInsert(new ObjectLogger({ level: 'debug' }));
    } finally {
      outSpy.mockRestore();
    }
    const live = written.join('').split('\n').filter((line) => line.includes('Insert operation failed'));
    expect(live).toHaveLength(1);
    expect(live[0]).toContain('"stack":"Error: UNIQUE constraint failed');
    expect(live[0]).toMatch(ESCAPED_FRAME);
  });
});

describe('the noise budget (formatter, #22160)', () => {
  it('withholds only stack TRACES — a `stack` key that names something prints as it was', () => {
    const named = record('Stack loaded {"stack":"support-desk","objects":2}');
    printBootDiagnostics({ lines: [named] });
    expect(linesWith('Stack loaded')).toEqual([`    ${named}`]);
    expect(linesWith('stack trace')).toEqual([]);
  });

  it('keeps the alarm when the capture dropped records — unread records are not called informational', () => {
    printBootDiagnostics({ lines: [record('Service not provided — using in-memory fallback')], dropped: 3 });
    const header = linesWith('Boot diagnostics');
    expect(header).toHaveLength(1);
    expect(header[0]).toMatch(/^ {2}⚠ /);
    expect(header[0]).not.toContain('needs your attention');
  });
});
