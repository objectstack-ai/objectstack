// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A real app, ready to be asked: its built file started on a fresh database,
 * and its own setup run (`app.setup` of the app card), which creates the
 * records and the people and hands back one API key for each person.
 *
 * The setup is a command of the app's repository, run in the card's directory.
 * It reads one JSON object on stdin ({@link AppSetupInput}) and writes
 * `{ "people": { "PERSON": { "apiKey": "…" } } }` to `answerFile`. The
 * administrator's key and password reach it on stdin alone, never as an
 * argument or in the environment; the answer file is the runner's own, mode
 * 0600 in a directory only its owner opens, deleted once read.
 *
 * Nothing is asked unless the command exits 0 and each person of the card has
 * a key that opens the MCP door and belongs to a user of its own, never to the
 * administrator.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { z } from 'zod';

import type { LoadedAppCard } from '../app-card.js';
import type { AppHarness } from './app.js';
import { subscriptionOnlyEnv } from './driver.js';
import type { ProjectOps } from './orchestrate.js';
import type { SecretFilter } from './secrets.js';

/** What the setup reads on stdin. */
export interface AppSetupInput {
  baseUrl: string;
  admin: { email: string; password: string; apiKey: string };
  /** The card's fixed day, or the day of the run where it names none. */
  today: string;
  /** The ids of `run.people`. */
  people: string[];
  answerFile: string;
}

export const DEFAULT_SETUP_TIMEOUT_MIN = 10;

/** Why an app could not be asked. `message` may be published; `detail` is for the person at the terminal, already filtered. */
export class AppNotReadyError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
    this.name = 'AppNotReadyError';
  }
}

const AnswerSchema = z.strictObject({ people: z.record(z.string(), z.strictObject({ apiKey: z.string().min(16) })) });

/** The app as its people reach it: each person's own key for the MCP door. */
export interface AppDoor {
  mcpUrl: string;
  keys: ReadonlyMap<string, string>;
}

/** Run `command` in `cwd` with `input` on stdin; its whole process group ends with it, or at the limit. */
function runSetup(command: readonly string[], cwd: string, input: string, timeoutMs: number): Promise<{ exit: number | null; timedOut: boolean; tail: string }> {
  return new Promise((done) => {
    const child = spawn(command[0]!, command.slice(1), { cwd, env: subscriptionOnlyEnv(), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let tail = '';
    let timedOut = false;
    const keep = (d: Buffer) => void (tail = (tail + d.toString()).slice(-8_000));
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.stdin.on('error', () => {}); // a command that never reads its input still has its exit code judged
    child.stdin.end(input);
    const endGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      endGroup();
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ exit: null, timedOut, tail: String(e) });
    });
    child.on('exit', endGroup); // what it left running would hold the output open, and the keys
    child.on('close', (exit) => {
      clearTimeout(timer);
      done({ exit, timedOut, tail });
    });
  });
}

/** Call the app's setup and answer each person's key, checked; every key is in `filter` before anything else is done with it. */
export async function setUpApp(loaded: LoadedAppCard, app: AppHarness, admin: { email: string; password: string }, today: string, filter: SecretFilter): Promise<AppDoor> {
  const { card } = loaded;
  const setup = card.app.setup;
  if (!setup) throw new AppNotReadyError('the card names no `app.setup`');
  const people = card.run.people.map((p) => p.id);
  const adminKey = await app.adminApiKey();
  filter.add(adminKey, 'administrator');
  const dir = mkdtempSync(join(tmpdir(), 'app-setup-')); // 0700
  const answerFile = join(dir, 'answer.json');
  const keys = new Map<string, string>();
  try {
    writeFileSync(answerFile, '', { mode: 0o600 });
    const input: AppSetupInput = { baseUrl: app.baseUrl, admin: { ...admin, apiKey: adminKey }, today, people, answerFile };
    const minutes = setup.timeoutMinutes ?? DEFAULT_SETUP_TIMEOUT_MIN;
    const run = await runSetup(setup.command, dirname(resolve(loaded.file)), JSON.stringify(input), minutes * 60_000);
    const text = readFileSync(answerFile, 'utf8');
    const answer = AnswerSchema.safeParse(jsonOf(text));
    // Before its output is shown: it may hold a key it made, and so may the answer of a setup that failed.
    for (const [who, { apiKey }] of Object.entries(answer.data?.people ?? {})) filter.add(apiKey, who);
    const detail = filter.text(run.tail);
    if (run.timedOut) throw new AppNotReadyError(`the setup did not end within ${minutes} min`, detail);
    if (run.exit !== 0) throw new AppNotReadyError(run.exit === null ? 'the setup could not be started, or was killed' : `the setup exited ${run.exit}`, detail);
    if (!answer.success) throw new AppNotReadyError('the setup wrote no answer of the shape { "people": { "PERSON": { "apiKey": "…" } } }', detail);
    const given = Object.keys(answer.data.people);
    const missing = people.filter((p) => !given.includes(p));
    if (missing.length > 0) throw new AppNotReadyError(`the setup gave no key for ${missing.join(', ')}`, detail);
    if (given.length > people.length) throw new AppNotReadyError('the setup gave a key for somebody the card does not name', detail);
    for (const p of people) keys.set(p, answer.data.people[p]!.apiKey);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await checkKeys(app, keys);
  return { mcpUrl: app.mcpUrl, keys };
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Each key opens the MCP door and belongs to a user of its own, none of them the administrator. */
async function checkKeys(app: AppHarness, keys: ReadonlyMap<string, string>): Promise<void> {
  if (!app.keyOwner) throw new AppNotReadyError('this harness cannot tell whose a key is');
  const owners = new Map<string, string>();
  for (const [person, key] of keys) {
    const { opens, userId } = await app.keyOwner(key);
    if (!opens) throw new AppNotReadyError(`the key of ${person} does not open the MCP door`);
    if (userId === undefined) throw new AppNotReadyError(`the server lists no owner for the key of ${person}`);
    if (userId === app.adminUserId()) throw new AppNotReadyError(`the key of ${person} is the administrator's: create a user and make the key in that user's session`);
    const other = owners.get(userId);
    if (other !== undefined) throw new AppNotReadyError(`${other} and ${person} share one user: each person asks as themselves`);
    owners.set(userId, person);
  }
}

/** Start the app's built file `artifact` in the blank project `host`, set it up, `use` it, and stop it. */
export async function withRealApp<T>(
  loaded: LoadedAppCard,
  ctx: { ops: Pick<ProjectOps, 'boot' | 'harness'>; host: string; artifact: string; admin: { email: string; password: string }; today: string; filter: SecretFilter },
  use: (door: AppDoor) => Promise<T>,
): Promise<T> {
  const booted = await ctx.ops.boot(ctx.host, { artifact: resolve(ctx.artifact) }).catch((e: unknown) => {
    throw new AppNotReadyError('the app did not start from its built file', ctx.filter.error(e).message);
  });
  try {
    const app = ctx.ops.harness(booted.url);
    const door = await (async () => {
      try {
        await app.signInAdmin();
        return await setUpApp(loaded, app, ctx.admin, ctx.today, ctx.filter);
      } catch (e) {
        throw e instanceof AppNotReadyError ? e : new AppNotReadyError('the app answered the administrator with an error before the first question', ctx.filter.error(e).message);
      }
    })();
    return await use(door);
  } finally {
    await booted.stop();
  }
}
