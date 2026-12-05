// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `gallery-publish --gallery DIR --id-prefix PREFIX [flags]` — the command
 * line of `publish.ts`. The published bin reaches it as
 * `npx @objectstack/scenarios gallery-publish …` (`bin.ts`, through the
 * `export-check` entry, `check-cli.ts`), so it loads no runner, scorer or
 * browser.
 *
 *   --gallery DIR       the gallery checkout (index.json, apps/) (required)
 *   --id-prefix PREFIX  the reverse-domain prefix of every package id: `<PREFIX>.<app id>`,
 *                       `_` spelled `-` (required; the publishing organization's own domain)
 *   --icon-url URL      the listing icon (`{id}` is replaced with the app id); preferred
 *   --icon-file PATH    an icon file the control plane uploads instead (it needs an icon store)
 *   --server URL        the control plane (default: OS_CLOUD_URL, else https://cloud.objectos.ai)
 *   --license SPDX      the listing licence (default Apache-2.0)
 *   --gallery-url URL   the gallery's web address, for the listing links (default the GitHub repository)
 *   --only ID[,ID]      only these apps
 *   --work DIR          where each source is copied, built and published from (default: a temp
 *                       directory, removed after a run with no failure)
 *   --dry-run           print, per app, publish or skip and the exact commands; build, write and publish
 *                       nothing (not even --work DIR is created)
 *
 * The publishing CLI is installed into a temp directory of its own, apart from
 * the work directory, and removed after every run.
 *
 * The API key comes from `OS_CLOUD_API_KEY` only. Exit 0 when every app was
 * published or skipped (or, dry, planned), 1 on a refusal or any failed app,
 * 2 on a usage error.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { galleryPublish, PublishRefusal, renderOutcomes, type PublishDeps } from './publish.js';

export const PUBLISH_USAGE = `Usage: gallery-publish --gallery DIR --id-prefix PREFIX [--icon-url URL | --icon-file PATH] [--server URL]
                       [--license SPDX] [--gallery-url URL] [--only ID[,ID]] [--work DIR] [--dry-run]
  publish each gallery app whose framework version the marketplace does not hold yet (os package publish --submit);
  the API key is read from OS_CLOUD_API_KEY and from nowhere else`;

export interface PublishCliArgs {
  gallery: string;
  idPrefix: string;
  iconUrl?: string;
  iconFile?: string;
  server?: string;
  license?: string;
  galleryUrl?: string;
  only?: string[];
  work?: string;
  dryRun: boolean;
}

export class PublishUsageError extends Error {}

export function parsePublishArgs(argv: readonly string[]): PublishCliArgs {
  const a: Partial<PublishCliArgs> & { dryRun: boolean } = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new PublishUsageError(`${flag} needs a value`);
      return v;
    };
    if (flag === '--gallery') a.gallery = val();
    else if (flag === '--id-prefix') a.idPrefix = val();
    else if (flag === '--icon-url') a.iconUrl = val();
    else if (flag === '--icon-file') a.iconFile = val();
    else if (flag === '--server') a.server = val();
    else if (flag === '--license') a.license = val();
    else if (flag === '--gallery-url') a.galleryUrl = val();
    else if (flag === '--only') a.only = val().split(',').map((s) => s.trim()).filter(Boolean);
    else if (flag === '--work') a.work = val();
    else if (flag === '--dry-run') a.dryRun = true;
    // ⛔ No key flag: a key on the command line is in the shell history and the process list.
    else if (flag === '--token' || flag === '--api-key' || flag === '-t') throw new PublishUsageError(`${flag} is not accepted: the API key is read from OS_CLOUD_API_KEY only`);
    else throw new PublishUsageError(`unknown flag \`${flag}\``);
  }
  if (!a.gallery) throw new PublishUsageError('--gallery DIR is required: the gallery checkout whose apps are published');
  if (!a.idPrefix) throw new PublishUsageError('--id-prefix PREFIX is required: the reverse-domain prefix of every package id, which is permanent once published');
  if (a.iconUrl !== undefined && a.iconFile !== undefined) throw new PublishUsageError('pass --icon-url or --icon-file, not both');
  return a as PublishCliArgs;
}

/**
 * The real child process: output kept whole (stdout and stderr together), never
 * echoed. On POSIX the child leads a process group of its own, and the whole
 * group is killed the moment the child exits (or times out): a process an
 * install script or a build left running in that group does not outlive its
 * step, nor hold the run open. A process that leaves the group (`setsid`, a
 * double fork) is not killed and can read the key of a later child.
 */
export const spawnChild: PublishDeps['spawn'] = (cmd, args, opts) =>
  new Promise((done) => {
    const group = process.platform !== 'win32';
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'], detached: group });
    let output = '';
    const keep = (d: Buffer) => {
      output = (output + d.toString()).slice(-64_000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (group && child.pid !== undefined) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        // the group is already gone
      }
    };
    const timer = setTimeout(() => kill('SIGKILL'), opts.timeoutMs);
    let exitCode: number | null = null;
    child.on('exit', (code) => {
      exitCode = code;
      kill('SIGKILL');
    });
    child.on('close', () => {
      clearTimeout(timer);
      done({ exit: exitCode, output });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ exit: null, output: `${output}\n${String(e)}` });
    });
  });

export const fetchJson: PublishDeps['fetchJson'] = async (url) => {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  return { status: res.status, body };
};

export interface PublishCliDeps extends Partial<PublishDeps> {
  io?: { out: (l: string) => void; err: (l: string) => void };
}

export async function main(argv: readonly string[], deps: PublishCliDeps = {}): Promise<number> {
  const io = deps.io ?? { out: (l: string) => console.log(l), err: (l: string) => console.error(l) };
  let args: PublishCliArgs;
  try {
    args = parsePublishArgs(argv);
  } catch (e) {
    if (!(e instanceof PublishUsageError)) throw e;
    io.err(`gallery-publish: ${e.message}`);
    io.err(PUBLISH_USAGE);
    return 2;
  }
  // A dry run creates nothing: the directories it prints are where a real run would put them.
  const work = resolve(args.work ?? (args.dryRun ? join(tmpdir(), 'gallery-publish-work') : mkdtempSync(join(tmpdir(), 'gallery-publish-'))));
  const cliDir = args.dryRun ? join(tmpdir(), 'gallery-publish-cli') : mkdtempSync(join(tmpdir(), 'gallery-publish-cli-'));
  if (!args.dryRun) mkdirSync(work, { recursive: true });
  const cleanup = (keepWork: boolean) => {
    if (args.dryRun) return;
    rmSync(cliDir, { recursive: true, force: true });
    if (!keepWork && args.work === undefined) rmSync(work, { recursive: true, force: true });
  };
  try {
    const outcomes = await galleryPublish(
      {
        galleryDir: resolve(args.gallery),
        idPrefix: args.idPrefix,
        workDir: work,
        cliDir,
        dryRun: args.dryRun,
        ...(args.iconUrl !== undefined ? { iconUrl: args.iconUrl } : {}),
        ...(args.iconFile !== undefined ? { iconFile: resolve(args.iconFile) } : {}),
        ...(args.server !== undefined ? { server: args.server } : {}),
        ...(args.license !== undefined ? { license: args.license } : {}),
        ...(args.galleryUrl !== undefined ? { galleryUrl: args.galleryUrl } : {}),
        ...(args.only !== undefined ? { only: args.only } : {}),
      },
      { env: deps.env ?? process.env, spawn: deps.spawn ?? spawnChild, fetchJson: deps.fetchJson ?? fetchJson },
    );
    for (const line of renderOutcomes(outcomes)) io.out(line);
    const failed = outcomes.some((o) => o.kind === 'failed');
    if (failed && !args.dryRun) io.err(`work directory: ${work}`);
    cleanup(failed);
    return failed ? 1 : 0;
  } catch (e) {
    cleanup(false);
    if (!(e instanceof PublishRefusal)) throw e;
    io.err(`gallery-publish: refused — ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    },
  );
}
