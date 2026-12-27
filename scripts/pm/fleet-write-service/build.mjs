#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/build — bundle the Worker from this checkout, and say when a deployed one lags behind.
 *
 *   node scripts/pm/fleet-write-service/build.mjs                    # writes the bundle (OUTFILE), prints its stamp
 *   node scripts/pm/fleet-write-service/build.mjs --check-live URL   # compare the service at URL with this checkout
 *   node scripts/pm/fleet-write-service/build.mjs --check-live URL DEPLOY   # …and wait for that deploy's own version
 *
 * The bundle takes the validator and the op table from `scripts/pm/fleet-write/` as they stand in the checkout. The
 * stamp is the commit, whether the tree was dirty, and one digest over every repository file the bundle holds. Two
 * services with one digest run the same rules, whatever their commits, so `--check-live` on a `main` checkout answers
 * the question "does the deployed service run main's rules".
 *
 * esbuild comes from the one `tsup` installs, so the lockfile pins it and no dependency is added.
 *
 * ## Exit codes
 *
 *   0  built, or the live service matches.
 *   1  the live service LAGS: its digest is not this checkout's.
 *   2  usage.
 *   3  PREREQUISITE NOT MET: no install, no git, or no readable answer from URL. Nothing was judged.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../invoked-as.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '../../..');
/** Outside `scripts/`: the repository's script gates walk that tree, ignored files included, and would judge the bundle. */
export const OUTFILE = join(REPO_ROOT, 'node_modules/.cache/fleet-write-service/worker.mjs');
const STAMP_MODULE = join(HERE, 'stamp.mjs');
const STUBS = Object.freeze({
  child_process: join(HERE, 'stubs/node-child-process.mjs'),
  perf_hooks: join(HERE, 'stubs/node-perf-hooks.mjs'),
});
const NO_PACKAGE = join(HERE, 'stubs/no-package.mjs');

export const EXIT_LAGS = 1;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = 3;

function esbuildOfTsup() {
  const fromRoot = createRequire(join(REPO_ROOT, 'package.json'));
  return createRequire(fromRoot.resolve('tsup'))('esbuild');
}

/**
 * Node built-ins the runtime has stay imports; the two it lacks and every npm package become a stub that throws.
 *
 * So does every `import()`. The relay's modules load that way what only their self-tests, the seat's own checks and the
 * governed-review rows need, and the service takes none of those ops. Bundled, they would also never finish loading:
 * `check-half-states.mjs` awaits one at its top level, and in one file that closes a circle of modules waiting on each other.
 */
const workerImports = {
  name: 'worker-imports',
  setup(build) {
    build.onResolve({ filter: /.*/ }, ({ kind }) => (kind === 'dynamic-import' ? { path: NO_PACKAGE } : undefined));
    build.onResolve({ filter: /^[^./]/ }, ({ path, kind }) => {
      if (kind === 'entry-point') return undefined;
      const builtin = path.replace(/^node:/, '');
      if (STUBS[builtin]) return { path: STUBS[builtin] };
      return path.startsWith('node:') ? { path, external: true } : { path: NO_PACKAGE };
    });
  },
};

const stampWith = (stamp) => ({
  name: 'stamp',
  setup(build) {
    build.onLoad({ filter: /[\\/]fleet-write-service[\\/]stamp\.mjs$/ }, () => ({ contents: `export const STAMP = Object.freeze(${JSON.stringify(stamp)});`, loader: 'js' }));
  },
});

async function bundle(stamp) {
  const result = await esbuildOfTsup().build({
    absWorkingDir: REPO_ROOT,
    entryPoints: [join(HERE, 'worker.mjs')],
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    // The import chain derives paths from its own URL at load; a Worker's module has none.
    define: { 'import.meta.url': '"file:///fleet-write-service/worker.mjs"' },
    plugins: [stampWith(stamp), workerImports],
    logLevel: 'silent',
  });
  const [{ imports }] = Object.values(result.metafile.outputs);
  return { text: result.outputFiles[0].text, inputs: Object.keys(result.metafile.inputs), imports: [...new Set(imports.map(({ path }) => path))] };
}

/** One digest over (path, content) of every repository file in the bundle, the stamp's placeholder aside. */
export function digestOf(paths, read = (path) => readFileSync(join(REPO_ROOT, path))) {
  const digest = createHash('sha256');
  for (const path of [...paths].sort()) digest.update(`${path}\0${createHash('sha256').update(read(path)).digest('hex')}\n`);
  return digest.digest('hex');
}

/** The bundle and its stamp, from this checkout. */
export async function buildService({ commit, dirty }) {
  const first = await bundle({ commit: null, dirty: null, sourceDigest: null });
  const sources = first.inputs.filter((path) => path !== relative(REPO_ROOT, STAMP_MODULE));
  const stamp = { commit, dirty, sourceDigest: digestOf(sources) };
  const { text, imports } = await bundle(stamp);
  return { text, stamp, sources, imports };
}

function gitState() {
  const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain') !== '' };
}

/** Whether a service's `/version` answer names this checkout's source, and the deploy when one is asked for; `null` when it is not such an answer. */
export function lagOf(live, stamp, deploy) {
  if (live?.service !== 'fleet-write-service' || !('sourceDigest' in live)) return null;
  return { lags: live.sourceDigest !== stamp.sourceDigest || (deploy !== undefined && live.deploy !== deploy), live: { commit: live.commit, sourceDigest: live.sourceDigest } };
}

export async function main(argv) {
  const [flag, live, deploy] = argv;
  if (argv.length > 0 && (flag !== '--check-live' || !live || argv.length > 3)) {
    console.error('usage: build.mjs [--check-live URL [DEPLOY]]');
    return EXIT_USAGE;
  }
  let built;
  try {
    built = await buildService(gitState());
  } catch (error) {
    console.error(`fleet-write-service: PREREQUISITE NOT MET, no bundle was built (run pnpm install): ${error.message}`);
    return EXIT_PREREQUISITE;
  }
  const { text, stamp, sources } = built;
  if (!live) {
    mkdirSync(dirname(OUTFILE), { recursive: true });
    writeFileSync(OUTFILE, text);
    console.log(`fleet-write-service: built ${relative(REPO_ROOT, OUTFILE)}, ${Buffer.byteLength(text)} bytes from ${sources.length} files\n${JSON.stringify(stamp)}`);
    return 0;
  }
  let lag = null;
  try {
    lag = lagOf(await (await fetch(new URL('/version', live))).json(), stamp, deploy);
  } catch {
    // Unreadable and "not this service" are one answer: nothing was judged.
  }
  if (!lag) {
    console.error('fleet-write-service: PREREQUISITE NOT MET, no fleet-write-service answered /version there.');
    return EXIT_PREREQUISITE;
  }
  console.log(`fleet-write-service: the live service ${lag.lags ? 'LAGS BEHIND this checkout' : 'matches this checkout'}\n  live      ${lag.live.sourceDigest} (commit ${lag.live.commit})\n  checkout  ${stamp.sourceDigest} (commit ${stamp.commit}${stamp.dirty ? ', dirty' : ''})`);
  return lag.lags ? EXIT_LAGS : 0;
}

if (isEntrypoint(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
