#!/usr/bin/env node
// npm-trust-next -- registers release.yml's publishes as TRUSTED PUBLISHERS of
// every package of the fixed group, so that no publish needs an npm token
// (ADR-0125, the amendments for #46481 and #48232).
//
//   node scripts/ci/npm-trust-next.mjs                        # print the commands, change nothing
//   node scripts/ci/npm-trust-next.mjs --run                  # run them, one package after another
//   node scripts/ci/npm-trust-next.mjs --run PKG [PKG…]       # only these members of the group
//   node scripts/ci/npm-trust-next.mjs --run --renew [PKG…]   # replace registrations that lapsed
//
//   … --environment release     # the publishes a person approves; without it, `npm-next`
//
// ⛔ `--run` is for the person who holds the npm account that publishes the
// packages, on their own machine, signed in with `npm login`. Never in CI, and
// never by an AI seat (ADR-0125, the amendment for #46481). It asks for no token and
// handles none: npm keeps the sign-in and asks for the second factor itself.
//
// ## What is registered
//
// Two registrations per package, one for each environment release.yml publishes
// from, each through npm's own command:
//
//   npm trust github PKG --file release.yml --repository objectstack-ai/objectstack \
//     --environment npm-next|release --allow-publish --yes
//
//   npm-next   the automatic `next` snapshot, with no reviewer
//   release    the stable release, and a `next` snapshot that waits for an approval
//
// ⛔ The environment is never left out. A registration without it accepts ANY
// job of release.yml that asks GitHub for an identity; with it, npm accepts the
// job that runs in that environment. `trustArgs` is the one place the command is
// built, and it takes no environment but these two.
//
// ⛔ And the environment comes FIRST. While a package is registered, the
// environment must exist and admit the branch `main` alone: a job that names an
// environment that does not exist creates it with no protection, so a release.yml
// changed on any branch could then publish the package. `release` must have a
// required reviewer besides: with the package registered, that approval is all
// that stands before a stable release. `--run` reads the settings from GitHub,
// with no sign-in, and registers nothing when they do not hold. When GitHub does
// not answer, it registers nothing either: somebody looks at the settings, and
// `--environment-checked` says so. That flag answers for a missing answer alone,
// never for settings that do not hold.
//
// ## Two registrations on one package
//
// npm takes up to ten per package since 2026-09-03 (github.blog/changelog,
// "multiple trusted publishing configurations"), while the documentation of its
// own command still says one. So where npm refuses the second, this stops at the
// first package instead of asking 115 times, and says to add it on the package's
// page. ⛔ The one that stands is never removed to make room: the other lane
// publishes with it. Try ONE package first, by its name.
//
// ## When, and how to go on after a stop
//
// npm drops a registration when the first publish through it does not follow
// within two days. `npm-next`: on the day the switch is turned on. `release`: a
// snapshot started by hand and approved on the same day is that publish for the
// whole group, and it moves `next` alone. npm opens a window of five
// minutes after a second factor when the person ticks that choice, and asks
// again when it closes; with the pause between two packages that is about
// eighty packages, so the whole group takes a second factor two or three times.
//
// A run that stopped is started again with the same command. npm refuses
// what a package has already, so after a refusal this asks npm what that is: the
// registration above is counted as done, another one is named and left alone
// (npm's `npm trust revoke` removes it), and no answer stops the run, since the
// next package would fail the same way.
//
// A registration that LAPSED must be deleted before it can be made again
// (docs.npmjs.com/trusted-publishers), and `npm trust list` does not tell it from
// one that holds. Only release.yml finds out, when npm refuses it a credential.
// `--renew` is the answer to that refusal: where the registration of THIS
// environment stands already, it is revoked by its id and made again. Never
// another registration, the other environment's included.
//
// A package must be on npm before it can be registered: scripts/ci/npm-debut.mjs.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from '../invoked-as.mjs';

/** What npm compares, letter for letter, with the identity GitHub gives the job. */
export const TRUST = Object.freeze({ repository: 'objectstack-ai/objectstack', file: 'release.yml' });
/** The environments release.yml publishes from: the unattended one, and the one a person approves. */
export const NEXT_ENVIRONMENT = 'npm-next';
export const STABLE_ENVIRONMENT = 'release';
export const TRUST_ENVIRONMENTS = Object.freeze([NEXT_ENVIRONMENT, STABLE_ENVIRONMENT]);
/** The first npm whose `npm trust` takes `--allow-publish`. */
export const TRUST_NPM_MIN = '11.15.0';
export const TRUST_SCRIPT = 'scripts/ci/npm-trust-next.mjs';
const PAUSE_MS = 2_000;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Whether X.Y.Z is at least MIN; anything that is not a version is not. No import, so the script runs in a checkout with nothing installed. */
export function atLeast(version, min) {
  const parts = (v) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v).trim())?.slice(1).map(Number);
  const [have, need] = [parts(version), parts(min)];
  if (!have || !need) return false;
  const at = have.findIndex((n, i) => n !== need[i]);
  return at === -1 || have[at] > need[at];
}

/** Whether GitHub's document of an environment names somebody who must approve. */
export const hasRequiredReviewer = (environment) => (environment?.protection_rules ?? []).some((rule) => rule.type === 'required_reviewers' && rule.reviewers?.length > 0);

/**
 * What is wrong with the environment NAME, from GitHub's documents (`null`:
 * there is none). Empty means it admits `main` alone and, where a person
 * approves, that somebody must.
 */
export function environmentProblems(environment, policies, name = NEXT_ENVIRONMENT) {
  if (environment === null) return [`the environment \`${name}\` does not exist, and a job naming it would create it with no protection`];
  const alone = environment.deployment_branch_policy?.custom_branch_policies === true && policies.length === 1 && policies[0].name === 'main' && (policies[0].type ?? 'branch') === 'branch';
  const problems = alone ? [] : [`the environment \`${name}\` must admit the branch \`main\` alone (its rules: ${policies.map((p) => `${p.type ?? 'branch'} ${p.name}`).join(', ') || 'none'})`];
  if (name === STABLE_ENVIRONMENT && !hasRequiredReviewer(environment)) problems.push(`the environment \`${name}\` has no required reviewer, so a stable release would publish by itself`);
  return problems;
}

/** The same, read from GitHub with no sign-in; throws when GitHub does not answer. */
async function readEnvironmentProblems(name, fetchImpl) {
  const url = `https://api.github.com/repos/${TRUST.repository}/environments/${name}`;
  const get = async (path) => {
    const res = await fetchImpl(`${url}${path}`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const environment = await get('');
  if (environment?.deployment_branch_policy?.custom_branch_policies !== true) return environmentProblems(environment, [], name);
  const listed = await get('/deployment-branch-policies?per_page=100');
  if (!Array.isArray(listed?.branch_policies)) throw new Error('no list of its branch rules');
  return environmentProblems(environment, listed.branch_policies, name);
}

export function trustArgs(name, environment = NEXT_ENVIRONMENT) {
  if (!TRUST_ENVIRONMENTS.includes(environment)) throw new Error(`no publish runs in the environment ${JSON.stringify(environment)}`);
  return ['trust', 'github', name, '--file', TRUST.file, '--repository', TRUST.repository, '--environment', environment, '--allow-publish', '--yes'];
}

/** The objects `npm trust list --json` prints one after another, or `null` when that is not what TEXT is. */
export function parseTrustList(text) {
  const chunks = String(text).split(/(?<=^\})\s*$/m).map((s) => s.trim()).filter(Boolean);
  try {
    const items = chunks.map((chunk) => JSON.parse(chunk)).flat();
    return items.every((item) => item && typeof item === 'object' && !item.error) ? items : null;
  } catch {
    return null;
  }
}

/** Whether ITEM is the registration `trustArgs` makes for ENVIRONMENT. */
export function isOurTrust(item, environment = NEXT_ENVIRONMENT) {
  return item.type === 'github' && ['repository', 'file'].every((key) => item[key] === TRUST[key]) && item.environment === environment && Array.isArray(item.permissions) && item.permissions.includes('createPackage');
}

/**
 * Register NAMES in order. `npm(args, { capture })` runs one npm command and
 * answers `{ status, stdout }`. Returns what became of each package; `stopped`
 * is the first one npm gave no answer about, `single` the first one where npm
 * refused ENVIRONMENT beside the registration of the other environment.
 */
export async function register(names, { npm, environment = NEXT_ENVIRONMENT, renew = false, sleep, log = console.log }) {
  const result = { created: [], renewed: [], already: [], different: [], stopped: null, single: null };
  for (const [i, name] of names.entries()) {
    if (i > 0) await sleep(PAUSE_MS);
    log(`[${i + 1}/${names.length}] ${name}`);
    if (npm(trustArgs(name, environment), { capture: false }).status === 0) {
      result.created.push(name);
      continue;
    }
    await sleep(PAUSE_MS);
    const read = () => {
      const listed = npm(['trust', 'list', name, '--json'], { capture: true });
      return listed.status === 0 ? parseTrustList(listed.stdout) : null;
    };
    let items = read();
    if (items === null) {
      // npm cannot ask for the second factor while its answer is read by this
      // script, so the same question goes to the terminal once.
      log('  npm did not say what this package has. Asking again in the terminal: if it wants the second factor, tick the choice to skip it for five minutes.');
      await sleep(PAUSE_MS);
      if (npm(['trust', 'list', name], { capture: false }).status === 0) {
        await sleep(PAUSE_MS);
        items = read();
      }
    }
    const ours = items?.filter((item) => isOurTrust(item, environment)) ?? [];
    if (renew && ours.length) {
      const steps = [...ours.map(({ id }) => ['trust', 'revoke', name, '--id', String(id)]), trustArgs(name, environment)];
      let ok = true;
      for (const args of steps) {
        await sleep(PAUSE_MS);
        ok = ok && npm(args, { capture: false }).status === 0;
      }
      if (!ok) {
        result.stopped = name;
        break;
      }
      result.renewed.push(name);
    } else if (ours.length) {
      log(`  already registered: npm's refusal above is expected.`);
      result.already.push(name);
    } else if (items?.some((item) => TRUST_ENVIRONMENTS.some((other) => isOurTrust(item, other)))) {
      result.single = name;
      break;
    } else if (items?.length) {
      log(`  has another registration (${items.map((t) => `id ${t.id}: ${t.type} ${t.repository ?? '?'} ${t.file ?? '?'}, environment ${t.environment ?? 'none'}, ${(t.permissions ?? []).join('+') || 'no permission'}`).join('; ')}). Left as it is.`);
      result.different.push(name);
    } else {
      result.stopped = name;
      break;
    }
  }
  return result;
}

/** The members of the fixed group, or those of them NAMED; throws on a name outside it. */
export function membersToRegister(config, named = []) {
  const fixed = config?.fixed;
  if (!Array.isArray(fixed) || fixed.length !== 1 || !fixed[0]?.length) throw new Error('.changeset/config.json must carry exactly one non-empty `fixed` group');
  const unknown = named.filter((name) => !fixed[0].includes(name));
  if (unknown.length) throw new Error(`not in the fixed group: ${unknown.join(', ')}`);
  return named.length ? named : [...fixed[0]].sort();
}

function runNpm(args, { capture }) {
  // npm asks for the second factor only when stdin AND stdout are a terminal,
  // so stdout is taken for the read alone.
  const res = spawnSync('npm', args, { stdio: ['inherit', capture ? 'pipe' : 'inherit', 'inherit'], encoding: 'utf8', shell: process.platform === 'win32' });
  if (res.error) throw new Error(`npm could not be started: ${res.error.message}`);
  if (res.signal) throw new Error(`npm was stopped by ${res.signal}`);
  return { status: res.status, stdout: res.stdout ?? '' };
}

export async function main(argv = process.argv.slice(2), { env = process.env, npm = runNpm, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, error = console.error, config = null, fetchImpl = fetch, tty = process.stdin.isTTY && process.stdout.isTTY } = {}) {
  const at = argv.indexOf('--environment');
  const environment = at === -1 ? NEXT_ENVIRONMENT : argv[at + 1];
  argv = at === -1 ? argv : argv.toSpliced(at, 2);
  const flags = argv.filter((a) => a.startsWith('-'));
  const run = flags.includes('--run');
  const renew = flags.includes('--renew');
  const checked = flags.includes('--environment-checked');
  if (flags.some((f) => !['--run', '--renew', '--environment-checked'].includes(f)) || ((renew || checked) && !run) || !TRUST_ENVIRONMENTS.includes(environment)) {
    error(`usage: ${TRUST_SCRIPT} [--environment ${TRUST_ENVIRONMENTS.join('|')}] [--run [--renew] [--environment-checked]] [PACKAGE…]   (without --run it prints the commands and changes nothing)`);
    return 1;
  }
  try {
    const names = membersToRegister(config ?? JSON.parse(readFileSync(resolve(ROOT, '.changeset/config.json'), 'utf8')), argv.filter((a) => !a.startsWith('-')));
    if (!run) {
      for (const name of names) log(`npm ${trustArgs(name, environment).join(' ')}`);
      error(`${names.length} package(s). Printed only, nothing was sent to npm. To register them, run the same command with --run.`);
      return 0;
    }
    if (env.CI || env.GITHUB_ACTIONS) throw new Error('a registration needs a person with a second factor: run this on your own machine, never in CI');
    if (!tty) throw new Error('npm asks for the second factor only in a terminal: run this in one, with no pipe');
    const version = npm(['--version'], { capture: true }).stdout.trim();
    if (!atLeast(version, TRUST_NPM_MIN)) throw new Error(`npm ${version || '(no version)'} is too old: \`npm trust\` needs ${TRUST_NPM_MIN} or later (npm install -g npm@latest)`);
    let wrong = [];
    try {
      wrong = await readEnvironmentProblems(environment, fetchImpl);
    } catch (err) {
      const unread = `GitHub did not say how the environment ${environment} is set up (${err.message})`;
      if (!checked) throw new Error(`${unread}. It must exist and admit the branch main alone${environment === STABLE_ENVIRONMENT ? ', with a required reviewer' : ''}. Try again later, or have a repository administrator look at it (Settings, Environments) and then add --environment-checked`);
      log(`${unread}; going on, as --environment-checked says that somebody looked.`);
    }
    if (wrong.length) throw new Error(`${wrong.join('; ')}. A repository administrator sets it up first: with the packages registered and the environment missing or open, they could be published from any branch or with nobody's approval`);
    log(`Registering ${names.length} package(s) for ${TRUST.repository}, ${TRUST.file}, environment ${environment}. When npm asks for the second factor, tick the choice to skip it for five minutes; it asks again when they are over.`);
    const r = await register(names, { npm, environment, renew, sleep, log });
    log(`\n${r.created.length} registered now, ${r.renewed.length} renewed, ${r.already.length} already registered, ${r.different.length} with another registration, of ${names.length}.`);
    if (r.different.length) error(`Another registration stands on: ${r.different.join(', ')}. Look at it with \`npm trust list PKG\`, remove it with \`npm trust revoke PKG --id ID\` if nobody needs it, then run this again.`);
    if (r.single) error(`Stopped at ${r.single}: npm refused this registration, and the package has the one of release.yml's other environment. ⛔ Do not remove that one: the other publish needs it. npm's message is above. If it says that the package has a trusted publisher already, this npm takes one registration per package from the command line: add the second one on the page https://www.npmjs.com/package/${r.single}/access (Trusted Publisher: GitHub Actions, ${TRUST.repository}, ${TRUST.file}, environment ${environment}, allowed to publish). For any other message, run the same command again; what is done is skipped.`);
    if (r.stopped) error(`Stopped at ${r.stopped}: npm refused the registration and did not say what the package has (its message is above). Check \`npm whoami\`, that the account may publish the package, and that the choice to skip the second factor for five minutes was ticked, then run the same command again; what is done is skipped.`);
    if (r.already.length) log('npm does not say whether a registration that stood already has lapsed. If release.yml reports that npm refuses such a package, run this again with the same environment, --run --renew and its name.');
    if (r.stopped || r.single || r.different.length) return 1;
    log('Done. npm drops these registrations when the first publish after them does not follow within two days. ' + (environment === STABLE_ENVIRONMENT ? 'Today, start a `next` snapshot by hand (Actions, Release, Run workflow, snapshot_next) and have it approved: that publish makes them permanent and leaves `latest` alone.' : 'Turn the switch on today.'));
    return 0;
  } catch (err) {
    error(`${TRUST_SCRIPT}: ${err.message}. ${run ? 'What was registered before this stays; start again with the same command.' : 'Nothing was sent to npm.'}`);
    return 1;
  }
}

if (isEntrypoint(import.meta.url)) {
  process.exit(await main());
}
