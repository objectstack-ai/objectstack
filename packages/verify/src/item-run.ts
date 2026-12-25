// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/verify — one run of one hook, action or job (`os run`).
//
// The answer to "does the function I just changed do what I meant", in seconds
// and without the app's test suite. Nothing here runs a body: the app is booted
// by `bootStack` and the item goes through the door the server has for it.
//
//   hook    the write of its object that fires it, through the engine, as the
//           user: an insert, an update of a record, or a delete of one.
//   action  `POST /actions/OBJECT/NAME`, as the user.
//   job     `trigger()` of the job service, with no user, as its schedule
//           starts it.
//
// The database is the in-memory one of the boot, with the app's seed, so a run
// leaves nothing behind and never opens a database anybody keeps. What could
// still leave the process is stopped before the run:
//   - a mail or an SMS goes to the log transport, whatever `OS_EMAIL_*`,
//     `OS_MAIL_*` or `OS_SMS_*` says;
//   - the app's declared webhooks and its other jobs are not part of the boot;
//   - a flow stops at an outbound node, also one that a schedule starts while
//     the app is booting, and a write of the run to a datasource outside the
//     boot is refused: `./flow-run.ts`'s own rules;
//   - a job that is a `pull` from another system is not run.
// A function the app registers under `functions` is host code and not one of
// these: it can reach whatever this process can.

import { AsyncLocalStorage } from 'node:async_hooks';

import type { Plugin, PluginContext } from '@objectstack/core';
import { GLOBAL_ACTION_OBJECT_KEY, type HookMetricsRecorder, type ObjectQL, type OperationContext } from '@objectstack/objectql';
import { LogTransport } from '@objectstack/plugin-email';
import type { AutomationEngine } from '@objectstack/service-automation';
import { LogSmsTransport } from '@objectstack/service-sms';
import type { IJobService, Logger } from '@objectstack/spec/contracts';
import { findClosestMatches } from '@objectstack/spec/shared';
import { mapDataError } from '@objectstack/types';

import { bootStack, type VerifyStack } from './harness.js';
import type { EngineRow } from './handle.js';
import {
  confineToEphemeral,
  standInOutbound,
  type ConfinedRefusal,
  type OutboundStop,
} from './flow-run.js';
import { DEFAULT_SEED_SETTLE_TIMEOUT_MS, readSeedOutcome } from './seed-outcome.js';

/** What the caller asks to run. */
export interface ItemRunRequest {
  kind: 'hook' | 'action' | 'job';
  /** The item's name, or `OBJECT.NAME` where the name alone does not say which object. */
  name: string;
  /**
   * Hook: the field values of the write. Action: its parameters. A reference
   * takes an id, or a filter that finds exactly one record of its object: the
   * ids of seeded records are new in each boot.
   */
  input?: EngineRow;
  /** The record: its id, or a filter that finds exactly one. */
  record?: string | EngineRow;
  /** Email of the user: the development admin (the default) or a `demoStaff` account. */
  as?: string;
  /** The app's root, as `BootOptions.hostRoot`. */
  hostRoot?: string;
}

/**
 * What the run came to. `not_run`: the item itself never ran, though nothing
 * refused it (a hook whose condition did not hold).
 */
export type ItemRunVerdict = 'completed' | 'refused' | 'failed' | 'not_run';

/** One body that threw during the run, the item's own or one its writes set off. */
export interface ItemRunFailure {
  /** The body, as `hook 'NAME'`. */
  item: string;
  /** The place in the body, and the checksum its source map is found by; absent for a function outside the sandbox. */
  at?: string;
  checksum?: string;
  sourceLine?: string;
}

export interface ItemRunReport {
  kind: ItemRunRequest['kind'];
  name: string;
  object?: string;
  /** Who it ran as: the user's email, or `system`. */
  as: string;
  /** The write that fired the hook, or the record the action ran on. */
  record?: { id?: string; operation?: 'insert' | 'update' | 'delete' };
  verdict: ItemRunVerdict;
  /** Hook: the fields as stored that the write set or changed. Action: its answer. Job: its outcome. */
  result?: unknown;
  error?: { code?: string; status?: number; message: string };
  failures: ItemRunFailure[];
  /** The `ctx.log` lines of every body that ran, at every level. */
  log: Array<{ item: string; level: string; message: string; data?: unknown }>;
  /** What the run wrote besides the write that fired the hook, the platform's own rows about it (`sys_activity`, …) included. */
  writes: Array<{
    object: string;
    operation: string;
    ids: string[];
    /** The selection of a write that names no row by its id. */
    where?: unknown;
    data?: unknown;
    outcome: 'written' | 'refused';
    code?: string;
  }>;
  notes: string[];
  durationMs: number;
}

const COMMAND = 'os run';
const DEV_ADMIN = 'the development admin';
/** How long an `async` hook may run on after its write has returned. */
const ASYNC_HOOK_TIMEOUT_MS = 30_000;

/** A request that cannot be run as asked: the caller's to correct. */
function badRequest(message: string): Error {
  return Object.assign(new Error(message), { code: 'INVALID_REQUEST', status: 400 });
}

// ── The item, found in the app's own definitions ────────────────────────────

interface FoundItem {
  name: string;
  object?: string;
  definition: Record<string, unknown>;
}

const listOf = (value: unknown): Array<Record<string, unknown>> =>
  (Array.isArray(value) ? value : Object.values((value as object | undefined) ?? {})).filter(
    (item) => item !== null && typeof item === 'object',
  );

/** The app's own definition and each package it composes. */
const stacksOf = (config: any): any[] => [config, ...listOf(config?.packages).map((entry) => entry.manifest)].filter(Boolean);

function itemsOf(config: any, kind: ItemRunRequest['kind']): FoundItem[] {
  const found = new Map<string, FoundItem>();
  const add = (definition: Record<string, unknown>, object?: string): void => {
    if (typeof definition.name !== 'string') return;
    found.set(`${object ?? ''}.${definition.name}`, { name: definition.name, object, definition });
  };
  for (const stack of stacksOf(config)) {
    if (kind === 'job') listOf(stack.jobs).forEach((job) => add(job));
    if (kind === 'hook') {
      for (const hook of listOf(stack.hooks)) {
        for (const object of Array.isArray(hook.object) ? hook.object : [hook.object]) add(hook, object);
      }
    }
    if (kind === 'action') {
      listOf(stack.actions).forEach((action) => add(action, action.objectName as string | undefined));
      for (const object of listOf(stack.objects)) {
        listOf(object.actions).forEach((action) => add(action, object.name as string));
      }
    }
  }
  return [...found.values()];
}

function findItem(config: any, { kind, name }: ItemRunRequest): FoundItem {
  const dot = name.indexOf('.');
  const [object, bare] = dot < 0 ? [undefined, name] : [name.slice(0, dot), name.slice(dot + 1)];
  const items = itemsOf(config, kind);
  const spell = (item: FoundItem): string => (item.object ? `${item.object}.${item.name}` : item.name);
  const named = items.filter((item) => item.name === bare);
  const every = named.find((item) => item.object === '*');
  if (every) {
    if (!object) throw badRequest(`the ${kind} '${bare}' listens to every object: name one, as OBJECT.${bare}`);
    return { ...every, object };
  }
  const matches = object ? named.filter((item) => item.object === object) : named;
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw badRequest(`the ${kind} '${bare}' is on more than one object: name one of ${matches.map(spell).join(', ')}`);
  }
  if (items.length === 0) throw badRequest(`this app declares no ${kind}`);
  const near = findClosestMatches(bare, items.map((other) => other.name));
  const known = items.filter((other) => near.length === 0 || near.includes(other.name)).map(spell).sort();
  throw badRequest(`this app has no ${kind} '${name}'; ${near.length > 0 ? 'did you mean' : 'it has'} ${known.join(', ')}`);
}

/** The write that fires the hook, read off what the caller gave. */
function hookOperation(item: FoundItem, request: ItemRunRequest): 'insert' | 'update' | 'delete' {
  const operation = request.record === undefined ? 'insert' : request.input ? 'update' : 'delete';
  const events = listOfStrings(item.definition.events);
  const suffix = operation[0].toUpperCase() + operation.slice(1);
  if (!events.includes(`before${suffix}`) && !events.includes(`after${suffix}`)) {
    const how = { insert: 'no record', update: 'a record and an input', delete: 'a record and no input' }[operation];
    throw badRequest(
      `with ${how}, the run is ${operation === 'delete' ? 'a' : 'an'} ${operation}, and the hook ` +
        `'${item.name}' listens to ${events.join(', ') || 'no event'}. ` +
        'Give an input alone for an insert, a record and an input for an update, and a record alone for a delete',
    );
  }
  return operation;
}

const listOfStrings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

// ── What the run is watched by ──────────────────────────────────────────────

const BODY_LOG_RE = /^\[((?:hook|action|job) '[^']*')\] ([^]*)$/;
const BODY_THROW_RE = /^\[BodyRunner\] sandboxed (hook|action|job) (threw|refused)$/;
/** The two lines the engine writes for a hook whose failure does not reach its write. */
const HOOK_SWALLOWED_RE = /^\[hook\] (?:handler failed|async handler error)/;

interface Watch {
  plugin: Plugin;
  /** Take note of what runs from now on. */
  open(): void;
  readonly log: ItemRunReport['log'];
  readonly failures: Array<ItemRunFailure & { faulted: boolean; message?: string }>;
  /** Failures of hooks that did not fail their write, by the hook's name. */
  readonly swallowed: Map<string, string>;
  /** Runs of a hook that ended, and whether its condition ever kept it from running. */
  hookRuns(name: string, object: string): { ended: number; started: number; skipped: boolean };
  /** Resolves when an `async` hook ended after its write returned. */
  hookEnded(name: string, object: string): Promise<boolean>;
}

/**
 * The seams the engine and the kernel already have, held from the start of the
 * boot: the hook metrics recorder (hooks take it when they are bound) and the
 * kernel's logger, through which every body logs. The lines the report shows
 * are taken off the log; every other line goes where it went.
 */
function createWatch(stopped: OutboundStop[]): Watch {
  let isOpen = false;
  const log: Watch['log'] = [];
  const failures: Watch['failures'] = [];
  const swallowed = new Map<string, string>();
  const runs = new Map<string, { ended: number; started: number; skipped: boolean }>();
  const waiting = new Set<() => void>();
  const runsOf = (name: string, object: string | undefined) => {
    const key = `${object}.${name}`;
    return runs.get(key) ?? runs.set(key, { ended: 0, started: 0, skipped: false }).get(key)!;
  };

  const recorder: HookMetricsRecorder = {
    recordExecution(label) {
      if (!isOpen) return;
      runsOf(label.hook, label.object).ended += 1;
      for (const check of [...waiting]) check();
    },
    recordSkip(label, reason) {
      if (!isOpen) return;
      if (reason === 'condition') runsOf(label.hook, label.object).skipped = true;
      else runsOf(label.hook, label.object).started += 1;
    },
    recordRetry() {},
  };

  /** Whether the line is one the report shows. */
  const take = (level: string, message: string, meta?: Record<string, unknown>, error?: unknown): boolean => {
    const line = BODY_LOG_RE.exec(message);
    if (line) {
      log.push({ item: line[1], level, message: line[2], ...(meta === undefined ? {} : { data: meta }) });
      return true;
    }
    const thrown = BODY_THROW_RE.exec(message);
    if (thrown) {
      const [, kind, how] = thrown;
      const text = (key: string): Record<string, string> => (typeof meta?.[key] === 'string' ? { [key]: meta[key] as string } : {});
      failures.push({
        item: `${kind} '${String(meta?.[kind])}'`,
        ...text('at'),
        ...text('checksum'),
        ...text('sourceLine'),
        faulted: how === 'threw',
        message: how === 'threw' ? (error as Error | undefined)?.message : (meta?.message as string | undefined),
      });
      return true;
    }
    if (HOOK_SWALLOWED_RE.test(message) && typeof meta?.hook === 'string') {
      swallowed.set(meta.hook, String(meta.error));
      return true;
    }
    return false;
  };

  return {
    plugin: {
      name: 'com.objectstack.verify.item-run',
      version: '1.0.0',
      type: 'standard',
      requiresServices: ['objectql'],
      async init(ctx: PluginContext) {
        const logger = ctx.logger as Logger;
        for (const level of ['debug', 'info', 'warn', 'error'] as const) {
          const write = logger[level].bind(logger) as (...args: unknown[]) => void;
          logger[level] = (message: string, ...rest: unknown[]) => {
            // `error` alone takes the error before its fields.
            const [error, meta] = level === 'error' ? rest : [undefined, rest[0]];
            if (isOpen && take(level, message, meta as Record<string, unknown> | undefined, error)) return;
            write(message, ...rest);
          };
        }
        ctx.getService<ObjectQL>('objectql').setHookMetricsRecorder(recorder);
      },
      async start(ctx: PluginContext) {
        keepInLog(ctx, 'email', new LogTransport(ctx.logger));
        keepInLog(ctx, 'sms', new LogSmsTransport(ctx.logger));
        // Every trigger is bound at `kernel:ready`, so no flow has run yet.
        const automation = ctx.getServices().get('automation') as AutomationEngine | undefined;
        if (automation) standInOutbound(automation, stopped, COMMAND);
      },
    },
    open() {
      isOpen = true;
    },
    log,
    failures,
    swallowed,
    hookRuns: (name, object) => runsOf(name, object),
    hookEnded: (name, object) =>
      new Promise<boolean>((resolve) => {
        const done = (ended: boolean): void => {
          clearTimeout(timer);
          waiting.delete(check);
          resolve(ended);
        };
        const check = (): void => {
          if (runsOf(name, object).ended > 0) done(true);
        };
        const timer = setTimeout(() => done(false), ASYNC_HOOK_TIMEOUT_MS);
        waiting.add(check);
        check();
      }),
  };
}

/**
 * Hold a mail or SMS service on a transport that only logs. The service reads
 * `options.transport` at each send and its plugin replaces that one from the
 * settings (which the environment can set), so a transport handed to the
 * plugin would not stay.
 */
function keepInLog(ctx: PluginContext, name: 'email' | 'sms', transport: unknown): void {
  const service = ctx.getServices().get(name) as { options?: object } | undefined;
  if (!service) return;
  if (!service.options || !('transport' in service.options)) {
    throw new Error(`${COMMAND}: this app brings its own '${name}' service, which this command cannot keep from sending, so it did not run`);
  }
  Object.defineProperty(service.options, 'transport', { get: () => transport, set() {}, enumerable: true });
}

// ── The run ─────────────────────────────────────────────────────────────────

/**
 * The configuration without what would call out or run beside the item: the
 * app's declared webhooks, and every job but the one that is run.
 */
function onlyThe(item: FoundItem | undefined, config: any): any {
  const strip = (stack: any): any => ({
    ...stack,
    ...(stack?.webhooks === undefined ? {} : { webhooks: [] }),
    ...(stack?.jobs === undefined ? {} : { jobs: listOf(stack.jobs).filter((job) => job.name === item?.name) }),
  });
  const own = strip(config);
  if (!Array.isArray(own?.packages)) return own;
  return { ...own, packages: own.packages.map((entry: any) => (entry?.manifest ? { ...entry, manifest: strip(entry.manifest) } : entry)) };
}

/** Boot with packaged jobs scheduled, which a deployment switches on by itself and `trigger()` needs. */
async function withScheduledWork<T>(boot: () => Promise<T>): Promise<T> {
  const key = 'OS_AUTOMATION_SCHEDULED_WORK_ENABLED';
  const before = process.env[key];
  process.env[key] = 'true';
  try {
    return await boot();
  } finally {
    if (before === undefined) delete process.env[key];
    else process.env[key] = before;
  }
}

async function findRecord(stack: VerifyStack, object: string, record: string | EngineRow): Promise<EngineRow> {
  const where = typeof record === 'string' ? { id: record } : record;
  const rows = await stack.rows(object, where);
  if (rows.length === 1) return rows[0];
  // By name where the object has one: an id says nothing, and is another one in the next run.
  const { nameField } = (stack.metadata.object(object) ?? {}) as { nameField?: string };
  const names = rows.slice(0, 3).map((row) => String((nameField && row[nameField]) ?? row.id));
  throw badRequest(
    `the record must be one, and ${rows.length} of '${object}' match ${JSON.stringify(where)}` +
      (rows.length > 1 ? `: ${names.join(', ')}${rows.length > names.length ? ', …' : ''}` : ''),
  );
}

/** `input` with the id for each reference that is given as a filter. */
async function withReferences(stack: VerifyStack, item: FoundItem, input: EngineRow | undefined): Promise<EngineRow | undefined> {
  if (!input) return undefined;
  const fields = (stack.metadata.object(item.object ?? '') as { fields?: Record<string, { reference?: unknown }> } | undefined)?.fields;
  const params = listOf(item.definition.params);
  const resolved: EngineRow = {};
  for (const [name, value] of Object.entries(input)) {
    const declared = params.find((param) => param.name === name) ?? fields?.[name];
    const isFilter = value !== null && typeof value === 'object' && !Array.isArray(value) && typeof declared?.reference === 'string';
    resolved[name] = isFilter ? (await findRecord(stack, declared.reference as string, value as EngineRow)).id : value;
  }
  return resolved;
}

/** The fields of `after` that differ from `before`; of a new record, those that hold a value. */
function changedFields(before: EngineRow | undefined, after: EngineRow): EngineRow {
  return Object.fromEntries(
    Object.entries(after).filter(([key, value]) =>
      before ? JSON.stringify(value) !== JSON.stringify(before[key]) : value !== null && value !== undefined,
    ),
  );
}

/**
 * Boot the app, run one hook, action or job once, and report what it did. The
 * stack is this call's own and is stopped before it returns. A request that
 * names nothing to run throws; whatever the item does is on the report.
 */
export async function runItem(config: any, request: ItemRunRequest): Promise<ItemRunReport> {
  const { kind } = request;
  const item = findItem(config, request);
  const operation = kind === 'hook' ? hookOperation(item, request) : undefined;
  if (kind === 'job' && (request.input ?? request.record ?? request.as) !== undefined) {
    throw badRequest('a job takes no input, no record and no user: it runs as its schedule starts it');
  }
  if (kind === 'action' && request.record !== undefined && !item.object) {
    throw badRequest(`the action '${item.name}' belongs to no object, so it runs on no record`);
  }

  if (kind === 'job' && item.definition.pull !== undefined) {
    throw badRequest(`the job '${item.name}' has no function: it is a \`pull\` from another system, which this command does not call`);
  }

  const stopped: OutboundStop[] = [];
  const watch = createWatch(stopped);
  const boot = () => bootStack(onlyThe(kind === 'job' ? item : undefined, config), { hostRoot: request.hostRoot, extraPlugins: [watch.plugin] });
  const stack = await (kind === 'job' ? withScheduledWork(boot) : boot());
  try {
    return await runOnce(stack, request, item, operation, watch, stopped);
  } finally {
    await stack.stop();
  }
}

async function runOnce(
  stack: VerifyStack,
  request: ItemRunRequest,
  item: FoundItem,
  operation: 'insert' | 'update' | 'delete' | undefined,
  watch: Watch,
  stopped: OutboundStop[],
): Promise<ItemRunReport> {
  const { kind } = request;
  const report: ItemRunReport = {
    kind,
    name: item.name,
    ...(item.object ? { object: item.object } : {}),
    as: kind === 'job' ? 'system' : (request.as ?? DEV_ADMIN),
    verdict: 'completed',
    failures: [],
    log: watch.log,
    writes: [],
    notes: [],
    durationMs: 0,
  };

  // The seed goes on after a boot has returned; a run on half of it proves nothing.
  const seed = await readSeedOutcome(stack);
  if (seed.status === 'unsettled') throw new Error(`the app's seed was still being written after ${DEFAULT_SEED_SETTLE_TIMEOUT_MS / 1000} seconds, so nothing was run`);
  if (seed.hardFailures > 0) report.notes.push(`${seed.hardFailures} record(s) or reference(s) of the app's seed were refused at the start; \`os verify\` lists them`);

  let token = '';
  if (kind !== 'job') {
    try {
      token = await stack.signIn(request.as);
    } catch (e) {
      if (request.as === undefined) throw e;
      throw badRequest(`'${request.as}' could not sign in: a run takes the development admin or an account the app declares in \`demoStaff\``);
    }
  }
  const before = request.record === undefined ? undefined : await findRecord(stack, item.object!, request.record);
  const values = await withReferences(stack, item, request.input);
  const id = before?.id === undefined ? undefined : String(before.id);
  if (kind === 'hook') report.record = { ...(id ? { id } : {}), operation };
  else if (id) report.record = { id };

  const jobs = kind === 'job' ? stack.kernel.getService<IJobService>('job') : undefined;
  if (jobs && !(await jobs.listJobs!()).includes(item.name)) {
    throw badRequest(
      `the job '${item.name}' is not scheduled on this boot` +
        (item.definition.enabled === false ? ': it is switched off (`enabled: false`)' : '; run again with OS_LOG_LEVEL=info to see why'),
    );
  }

  const refused: ConfinedRefusal[] = [];
  const ql = stack.kernel.getService<ObjectQL>('objectql');
  if (!confineToEphemeral(ql, refused, COMMAND)) {
    throw new Error('the booted engine names no default driver, so the run cannot be kept to its own database and was not started');
  }
  // What a flow stopped at while the app was booting is not the run's.
  stopped.length = 0;

  let thrown: unknown;
  let failed = false;
  let answer: any;
  watch.open();
  const started = Date.now();
  const observed = await writesOf(ql, async () => {
    try {
      if (kind === 'hook') {
        const input = { ...values, ...(id ? { id } : {}) };
        answer = await stack.hooks.run(item.object!, operation as 'insert', input, { as: token });
        const runs = watch.hookRuns(item.name, item.object!);
        if (runs.started > 0 && !(await watch.hookEnded(item.name, item.object!))) {
          report.notes.push(`the hook is \`async\` and had not ended ${ASYNC_HOOK_TIMEOUT_MS / 1000} seconds after its write, so its result is not known`);
          failed = true;
        }
      } else if (kind === 'action') {
        answer = await stack.actions.run(item.object ?? GLOBAL_ACTION_OBJECT_KEY, item.name, {
          as: token,
          ...(id ? { recordId: id } : {}),
          params: values,
        });
      } else {
        await jobs!.trigger(item.name);
        const [run] = (await jobs!.getExecutions!(item.name, 1)) ?? [];
        answer = run && { outcome: run.status, ...(run.error ? { reason: run.error } : {}) };
        failed = run?.status !== 'success' && run?.status !== 'degraded';
        if (failed) thrown = new Error(run?.error ?? 'the job left no record of its run');
      }
    } catch (e) {
      thrown = e;
    }
  });
  report.durationMs = Date.now() - started;

  const own = `${kind} '${item.name}'`;
  report.failures = watch.failures.map(({ faulted: _faulted, message: _message, ...failure }) => failure);
  const firing = kind === 'hook' ? observed.find((write) => write.object === item.object && write.operation === operation) : undefined;
  report.writes = observed.filter((write) => write !== firing);
  for (const { object, datasource } of refused) report.notes.push(`a write to '${object}' was refused: it is kept in the datasource '${datasource}', outside this run's own database`);
  for (const { nodeId, nodeType } of stopped) report.notes.push(`a flow the run started stopped at its node '${nodeId}': a ${nodeType} node is not executed here`);

  if (thrown !== undefined) {
    const { status, body } = mapDataError(thrown) as { status: number; body?: { code?: unknown } };
    const error = thrown as { code?: unknown; status?: unknown; message?: unknown; userMessage?: unknown; innerMessage?: unknown };
    const code = [error.code, body?.code].find((c) => typeof c === 'string') as string | undefined;
    const band = typeof error.status === 'number' ? error.status : status;
    const fault = watch.failures.find((failure) => failure.faulted);
    failed ||= band >= 500 || fault !== undefined;
    report.verdict = failed ? 'failed' : 'refused';
    // A fault in the log's words, which the doors withhold from the caller; a
    // refusal in the sentence that the caller reads.
    const sentences = failed ? [fault?.message, error.message] : [error.userMessage, error.innerMessage, error.message];
    report.error = {
      ...(kind === 'job' ? {} : { ...(code ? { code } : {}), status: band }),
      message: (sentences.find((sentence) => typeof sentence === 'string' && sentence !== '') as string | undefined) ?? String(thrown),
    };
  } else {
    report.verdict = failed ? 'failed' : 'completed';
    if (kind === 'hook') {
      const storedId = id ?? (answer?.id === undefined ? undefined : String(answer.id));
      if (storedId) report.record!.id = storedId;
      const [after] = operation === 'delete' || !storedId ? [] : await stack.rows(item.object!, { id: storedId });
      if (after) report.result = changedFields(before, after);
    } else {
      report.result = answer;
    }
  }

  if (kind === 'hook') {
    const { ended, skipped } = watch.hookRuns(item.name, item.object!);
    const swallowed = watch.swallowed.get(item.name);
    if (swallowed !== undefined && thrown === undefined) {
      const failure = watch.failures.find((f) => f.item === own);
      report.verdict = failure && !failure.faulted ? 'refused' : 'failed';
      report.error = { message: failure?.message ?? swallowed };
      report.notes.push('the write itself was accepted: a hook with `onError: \'log\'`, or an `async` one, does not stop it');
    } else if (ended === 0 && !failed) {
      report.notes.push(
        thrown !== undefined
          ? 'the hook did not run: the write was refused before it'
          : skipped
            ? `the hook did not run: its condition did not hold for this write (${conditionOf(item.definition)})`
            : 'the hook did not run for this write',
      );
      if (thrown === undefined) report.verdict = 'not_run';
    }
  }
  return report;
}

function conditionOf(definition: Record<string, unknown>): string {
  const condition = definition.condition as string | { source?: string } | undefined;
  return typeof condition === 'string' ? condition : (condition?.source ?? '');
}

const WRITES: ReadonlySet<OperationContext['operation']> = new Set(['insert', 'update', 'delete', 'purge', 'restore']);

/**
 * Every write that `run` sets off, an `async` hook's included. Read off the
 * async context and not off the time it takes (as `observeWrites` does),
 * because the platform's own work after a boot can write beside it.
 */
async function writesOf(ql: ObjectQL, run: () => Promise<void>): Promise<ItemRunReport['writes']> {
  const inRun = new AsyncLocalStorage<true>();
  const writes: ItemRunReport['writes'] = [];
  const idsIn = (value: unknown): string[] =>
    (Array.isArray(value) ? value : [value]).flatMap((row: EngineRow | undefined) => (typeof row?.id === 'string' ? [row.id] : []));
  ql.registerMiddleware(async (op: OperationContext, next: () => Promise<void>) => {
    if (!inRun.getStore() || !WRITES.has(op.operation)) return next();
    const { data } = op;
    const where = op.options?.where as EngineRow | undefined;
    const write: ItemRunReport['writes'][number] = {
      object: op.object,
      operation: op.operation,
      ids: idsIn(where ?? (op.operation === 'update' ? data : undefined)),
      ...(where && idsIn(where).length === 0 ? { where } : {}),
      ...(data === undefined ? {} : { data: Array.isArray(data) ? data.map((row) => ({ ...row })) : { ...data } }),
      outcome: 'written',
    };
    writes.push(write);
    try {
      await next();
      if (op.operation === 'insert') write.ids = idsIn(op.result);
    } catch (error) {
      write.outcome = 'refused';
      const { code } = error as { code?: unknown };
      if (typeof code === 'string') write.code = code;
      throw error;
    }
  });
  await inRun.run(true, run);
  return writes;
}
