#!/usr/bin/env node
// npm-debut -- puts the name of a NEW package of the fixed group on npm, so that
// release.yml can publish it (ADR-0125, the amendment for #46514).
//
//   node scripts/ci/npm-debut.mjs            # name the members npm does not know, change nothing
//   node scripts/ci/npm-debut.mjs --run      # publish a placeholder 0.0.0 of each of them
//   node scripts/ci/npm-debut.mjs --run PKG  # only this one (several names may follow)
//
// ⛔ `--run` is for the person who holds the npm account that publishes the
// packages, on their own machine, signed in with `npm login`. Never in CI, and
// never by an AI seat (Prime Directive 15: it is a publish). It asks for no token
// and handles none: npm asks for the second factor itself.
//
// ## Why a placeholder
//
// release.yml publishes with GitHub's identity and holds no npm token, and npm
// registers a trusted publisher only on a package that exists
// (docs.npmjs.com/cli/commands/npm-trust). So the first version of a package
// cannot come from release.yml. Publishing the real one by hand would put a
// build of somebody's own machine on npm, with no provenance. What this
// publishes instead holds a package.json and a README that says what it is, and
// nothing that runs; `0.0.0` is below every release, and no range resolves to it
// once there is one.
//
// A first version takes `latest` whatever its tag. The next stable release moves
// `latest` to the real one, as it does for every package of the group. Until
// then `npm install PKG` gives the placeholder.
//
// ## Then, the same day
//
// Both registrations (scripts/ci/npm-trust-next.mjs, printed at the end), and a
// `next` snapshot that a person starts and approves: npm drops a registration
// that no publish follows within two days. Until the package is registered,
// release.yml refuses the whole group and names it, before anything is published.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from '../invoked-as.mjs';
import { membersToRegister, STABLE_ENVIRONMENT, TRUST, TRUST_SCRIPT } from './npm-trust-next.mjs';

export const DEBUT_SCRIPT = 'scripts/ci/npm-debut.mjs';
export const PLACEHOLDER_VERSION = '0.0.0';
const REGISTRY = 'https://registry.npmjs.org';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The files of the placeholder: no code, no script, no dependency. */
export function placeholderFiles(name) {
  const manifest = {
    name,
    version: PLACEHOLDER_VERSION,
    description: 'Placeholder that holds this name until the first release. It contains no code.',
    license: 'Apache-2.0',
    repository: { type: 'git', url: `git+https://github.com/${TRUST.repository}.git` },
    publishConfig: { access: 'public' },
  };
  return {
    'package.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'README.md': `# ${name}\n\nThis version holds the name and contains no code. The first release of the package is published from https://github.com/${TRUST.repository}.\n`,
  };
}

/** The NAMES npm has no version of, in order; throws when npm does not answer about one. */
export async function missingOnNpm(names, { fetchImpl = fetch } = {}) {
  const known = new Map();
  const ask = async (name) => {
    const res = await fetchImpl(`${REGISTRY}/-/package/${name.replace('/', '%2F')}/dist-tags`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) }).catch((err) => ({ ok: false, status: err.message }));
    if (!res.ok && res.status !== 404) throw new Error(`npm did not answer about ${name} (${res.status})`);
    known.set(name, res.ok);
  };
  for (let i = 0; i < names.length; i += 8) await Promise.all(names.slice(i, i + 8).map(ask));
  return names.filter((name) => !known.get(name));
}

function runNpm(args) {
  const res = spawnSync('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.error) throw new Error(`npm could not be started: ${res.error.message}`);
  return { status: res.status };
}

export async function main(argv = process.argv.slice(2), { env = process.env, npm = runNpm, fetchImpl = fetch, log = console.log, error = console.error, config = null, tty = process.stdin.isTTY && process.stdout.isTTY } = {}) {
  const flags = argv.filter((a) => a.startsWith('-'));
  const run = flags.includes('--run');
  if (flags.some((f) => f !== '--run')) {
    error(`usage: ${DEBUT_SCRIPT} [--run] [PACKAGE…]   (without --run it names the packages npm does not know and changes nothing)`);
    return 1;
  }
  try {
    const names = membersToRegister(config ?? JSON.parse(readFileSync(resolve(ROOT, '.changeset/config.json'), 'utf8')), argv.filter((a) => !a.startsWith('-')));
    if (run && (env.CI || env.GITHUB_ACTIONS)) throw new Error('a first publish needs a person with a second factor: run this on your own machine, never in CI');
    if (run && !tty) throw new Error('npm asks for the second factor only in a terminal: run this in one, with no pipe');
    const missing = await missingOnNpm(names, { fetchImpl });
    if (!missing.length) {
      log(`All ${names.length} package(s) are on npm. Nothing to do.`);
      return 0;
    }
    log(`Not on npm: ${missing.join(', ')}.`);
    if (!run) {
      log('Nothing was published. The person who holds the npm account runs the same command with --run.');
      return 0;
    }
    for (const name of missing) {
      const dir = mkdtempSync(join(tmpdir(), 'npm-debut-'));
      try {
        for (const [file, text] of Object.entries(placeholderFiles(name))) writeFileSync(join(dir, file), text);
        if (npm(['publish', dir, '--access', 'public', '--registry', REGISTRY]).status !== 0) throw new Error(`npm refused the placeholder of ${name} (its message is above). Check \`npm whoami\` and that the account may publish in the scope`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      log(`Published the placeholder ${name}@${PLACEHOLDER_VERSION}.`);
    }
    log(`\nNow, today, register ${missing.length === 1 ? 'it' : 'them'} for both publishes, then start a \`next\` snapshot by hand and have it approved:\n\n  node ${TRUST_SCRIPT} --run ${missing.join(' ')}\n  node ${TRUST_SCRIPT} --environment ${STABLE_ENVIRONMENT} --run ${missing.join(' ')}`);
    return 0;
  } catch (err) {
    error(`${DEBUT_SCRIPT}: ${err.message}. ${run ? 'What was published before this stays; the same command goes on with the rest.' : 'Nothing was published.'}`);
    return 1;
  }
}

if (isEntrypoint(import.meta.url)) {
  process.exit(await main());
}
