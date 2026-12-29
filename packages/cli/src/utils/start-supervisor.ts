// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os start` beside its `serve` child, without the memory it needed to get there.
 *
 * `os start` supervises: it resolves the boot, spawns `serve`, forwards
 * signals and follows the child out with its exit code. Before any of that,
 * loading the CLI imports every command file, and with them the runtime. The
 * supervision needs none of it, yet the process kept it, some 450 MB resident,
 * for the life of the server.
 *
 * Memory an imported module holds cannot be given back, so the process is
 * replaced: once `start` has decided how `serve` is to be spawned,
 * {@link replaceWithSmallSupervisor} executes THIS file in its place
 * (`execve(2)`: same pid, same stdio, same parent). The new process loads
 * `ServeRestartCoordinator` and nothing else, and spawns `serve` from it.
 *
 * ⛔ It does not become `serve` itself, although that would save one more
 * process: a stop that was asked for would then be reported to the caller as
 * whatever `serve` ended with, where the coordinator answers 0 for a `serve`
 * that the signal itself ended.
 *
 * Where the process cannot be replaced (Windows; Node before 22.15; the source
 * entry under tsx) the function returns, and `start` supervises from the
 * process it is in, through the same {@link superviseServe}.
 */

import { spawn } from 'child_process';
import { realpathSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ServeRestartCoordinator, type ServeChildLike } from './dev-restart.js';

const SELF = fileURLToPath(import.meta.url);

/** The emitted file. Another name means tsx on the `.ts` source, or a bundle: neither is an entry. */
const EMITTED_NAME = 'start-supervisor.js';

/** Between the `os start …` command line and the arguments of `serve`. */
const SERVE_ARGS_MARK = '--';

/**
 * Run `spawnChild` under the supervision `os dev` uses, as is: `start` never
 * calls `requestRestart`, so what is reached is that `beginShutdown` forwards
 * SIGINT / SIGTERM and lets the child's exit end the parent, that
 * `killChildOnParentExit` reaps the child on whatever path ends the parent,
 * and that a child that ends on its own ends the parent with its exit code, or
 * with 128 plus the signal's number where a signal ended it.
 * ⛔ No forwarding or reaping logic here: what a signal DOES belongs in the
 * coordinator, where `dev` gets the same change.
 */
export function superviseServe(spawnChild: () => ServeChildLike): void {
  const coordinator = new ServeRestartCoordinator({
    spawnChild,
    exitParent: (code) => process.exit(code),
  });
  process.on('SIGINT', () => coordinator.beginShutdown('SIGINT'));
  process.on('SIGTERM', () => coordinator.beginShutdown('SIGTERM'));
  process.on('exit', () => coordinator.killChildOnParentExit());
  coordinator.start();
}

/**
 * The command line this process is replaced with. It carries the operator's
 * own `os start …` words unchanged, so a process list still shows them and a
 * pattern matched on them still finds this process.
 */
export function smallSupervisorArgv(startArgv: readonly string[], serveArgs: readonly string[]): string[] {
  return [SELF, ...startArgv, SERVE_ARGS_MARK, ...serveArgs];
}

/** The reverse of {@link smallSupervisorArgv}, read from `process.argv.slice(2)`. */
export function readSmallSupervisorArgv(args: readonly string[]): { binPath: string; serveArgs: string[] } {
  return { binPath: args[0], serveArgs: args.slice(args.lastIndexOf(SERVE_ARGS_MARK) + 1) };
}

/**
 * Replace this process with the small supervisor of `serve`. Returns only when
 * it cannot, with nothing changed; the caller then supervises itself.
 *
 * @param serveArgs what follows `<bin> serve`. None of them is a bare `--`.
 * @param env the environment `serve` is to have.
 */
export function replaceWithSmallSupervisor(serveArgs: readonly string[], env: NodeJS.ProcessEnv): void {
  if (process.platform === 'win32' || typeof process.execve !== 'function') return;
  if (path.basename(SELF) !== EMITTED_NAME) return;
  // A caller that gave this process an IPC channel would see it close.
  if (process.channel) return;
  // Output a slow reader has not taken yet lives in this process alone.
  if (process.stdout.writableLength > 0 || process.stderr.writableLength > 0) return;
  const set = Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined);
  // Opened already: any ES import of `node:process` reads all three. Opening does not read.
  leaveBlocking(process.stdin);
  leaveBlocking(process.stdout);
  leaveBlocking(process.stderr);
  try {
    process.execve(
      process.execPath,
      [process.argv0, ...smallSupervisorArgv(process.argv.slice(1), serveArgs)],
      Object.fromEntries(set),
    );
  } catch {
    // Not available here after all: this process stays the supervisor.
  }
}

/**
 * Node makes a stdio pipe non-blocking when it opens it, notes how it found it,
 * and puts that back when it exits. The flag is on the pipe, not on the
 * process, and a replaced process never exits: its successor would note
 * "non-blocking" and leave the pipe that way for the shell or the log
 * collector that shares it.
 *
 * ⛔ Only for the moment before the replacement: `stderr-nonblocking.ts` says
 * what a blocking stderr does to a process that goes on writing.
 */
function leaveBlocking(stream: NodeJS.ReadStream | NodeJS.WriteStream): void {
  const { _handle: handle } = stream as unknown as { _handle?: { setBlocking?(blocking: boolean): void } | null };
  handle?.setBlocking?.(true);
}

function isEntry(): boolean {
  const main = process.argv[1];
  if (!main || path.basename(main) !== path.basename(SELF)) return false;
  try {
    return realpathSync(main) === realpathSync(SELF);
  } catch {
    return false;
  }
}

if (isEntry()) {
  const { binPath, serveArgs } = readSmallSupervisorArgv(process.argv.slice(2));
  superviseServe(() => spawn(process.execPath, [binPath, 'serve', ...serveArgs], { stdio: 'inherit' }));
}
