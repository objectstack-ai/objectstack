#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The decisions of `.github/workflows/docs-deploy.yml`: which commit a channel
 * builds, whether that commit describes the version npm serves as `latest`,
 * which address the result goes to, and what the build is told about the other
 * channel. The workflow holds no such rule itself. Nothing here deploys.
 *
 *   node scripts/docs-channel.mjs plan  --channel released|next --other-file FILE
 *   node scripts/docs-channel.mjs other --channel released|next --other-file FILE
 *   node scripts/docs-channel.mjs live  --channel released|next --origin URL
 *
 * - `plan` is what the workflow runs before anything is built. It exits 1 with
 *   the reason, so the job is red and the live site stays as it was, or prints
 *   the answers and writes them to `$GITHUB_OUTPUT`. It never falls back to
 *   `main` for the released site.
 * - `other` only writes FILE, for a local build that wants the cross-links.
 * - `live` reads the address after a deploy, as a reader without an account.
 *
 * FILE is the build input `OS_DOCS_OTHER_CHANNEL_FILE` (`lib/other-channel.ts`
 * says what the site does with it): the other channel's name, address and page
 * titles, read from git, so no page asks for anything when it is viewed.
 *
 * Plain Node with no dependency: `plan` runs before `pnpm install`.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { latestReleaseIn } from '../docs-version-inputs.mjs';
import { DOCS_SITE_ORIGIN } from '../redirects.mjs';

/**
 * Where each channel is served. `next` is a non-production deployment of the
 * same Vercel project behind a fixed alias. To move it to
 * `next.objectstack.ai`, change the address here; the host also needs its own
 * Deployment Protection Exception (docs/releases-maintenance.md, "The docs site").
 */
export const CHANNELS = {
  released: { origin: DOCS_SITE_ORIGIN, target: 'production', prod: '--prod' },
  next: { origin: 'https://objectstack-docs-next.vercel.app', target: 'preview', prod: '' },
};

const PROTECTION_SETTINGS =
  'https://vercel.com/d?to=%2F%5Bteam%5D%2F%5Bproject%5D%2Fsettings%2Fdeployment-protection';

/** A run that may not deploy: a pushed release branch builds only the released site. */
export function refuseRun({ channel, ref, hasToken }) {
  const fromReleaseBranch = channel === 'released' && /^refs\/heads\/docs-release\/\d+$/.test(ref ?? '');
  if (ref !== 'refs/heads/main' && !fromReleaseBranch) {
    throw new Error(
      `Docs Deploy publishes the docs site and runs only from main, or from a push to docs-release/MAJOR; this run is on ${ref || 'no ref'}. Re-run it with 'main' selected in the branch picker.`,
    );
  }
  if (!hasToken) {
    throw new Error(
      'The secret VERCEL_TOKEN is not visible to this run, so the docs site cannot be deployed and NOTHING is being updated. It is provided as an objectstack-ai ORGANIZATION secret: check that it still exists and that this repository is in its repository access list (org Settings -> Secrets and variables -> Actions). To replace it, create a token at vercel.com -> Account Settings -> Tokens scoped to the Object Stack team, and store it as VERCEL_TOKEN there (or as a repository secret of the same name). Then re-run this workflow.',
    );
  }
}

/** `docs-release/<major>`, the branch that holds the text of a released major. */
export function releaseBranch(latest) {
  if (!/^\d+\.\d+\.\d+$/.test(latest ?? '')) {
    throw new Error(
      `npm serves ${latest ? JSON.stringify(latest) : 'no version'} as latest of @objectstack/spec, expected X.Y.Z, so the docs cannot be matched to a release. Nothing is deployed.`,
    );
  }
  return `docs-release/${latest.split('.')[0]}`;
}

/** Why the release branch cannot stand for `latest`, or `undefined` when it can. */
export function branchProblem({ latest, branch }) {
  const name = releaseBranch(latest);
  const runbook = 'docs/releases-maintenance.md, "The docs site", has the commands.';
  if (!branch) return `npm serves ${latest} as latest and there is no branch ${name}. Cut it from the release tag: ${runbook}`;
  if (branch.release !== latest) {
    return `npm serves ${latest} as latest and ${name} describes ${branch.release ?? 'no release'}. Advance the branch to the release: ${runbook}`;
  }
  return undefined;
}

/** What is wrong with the answer a reader without an account gets, or `undefined`. */
export function liveProblem({ channel, status, location, robots }) {
  if (status >= 300 && status < 400 && /vercel\.com\/sso-api/.test(location ?? '')) {
    return `it asks for a Vercel login. Add its host under Deployment Protection Exceptions of the Vercel project (${PROTECTION_SETTINGS}).`;
  }
  if (status !== 200) return `it answers ${status}${location ? ` to ${location}` : ''}, expected 200.`;
  const noindex = /noindex/.test(robots ?? '');
  if (channel === 'next' && !noindex) return 'it does not send X-Robots-Tag: noindex, so search engines would index unreleased text.';
  if (channel === 'released' && noindex) return 'it sends X-Robots-Tag: noindex, so search engines would drop the docs.';
  return undefined;
}

/** `content/docs/a/index.mdx` -> `/docs/a`, the address fumadocs gives the page. */
export function pageUrl(file) {
  const slug = file.replace(/^content\/docs\//, '').replace(/\.mdx?$/, '').replace(/(^|\/)index$/, '');
  return slug ? `/docs/${slug}` : '/docs';
}

/** A one-line YAML scalar, as the pages' `title:` lines write them. */
export function yamlScalar(text) {
  const value = text.trim();
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  return value;
}

/** What the next docs are built from. A local run is as fresh as its last `git fetch`. */
const MAIN = 'origin/main';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** Every docs page of a commit, address -> title. */
function pagesAt(commit) {
  const pages = {};
  for (const line of git('grep', '--full-name', '-m1', '-E', '^title:', commit, '--', ':/content/docs/*.mdx').split('\n')) {
    const match = /^[^:]+:([^:]+):title:(.*)$/.exec(line);
    if (match) pages[pageUrl(match[1])] = yamlScalar(match[2]);
  }
  // `content/docs/protocol-upgrade/` is generated by the docs build and not in
  // git: an index, and one page per major above the migration support floor.
  const constant = (file, name) => {
    const found = new RegExp(`${name}\\b[^=\\n]*= *'?(\\d+)`).exec(git('show', `${commit}:${file}`));
    if (!found) throw new Error(`docs-channel: ${name} was not found in ${file} at ${commit}.`);
    return Number(found[1]);
  };
  const floor = constant('packages/spec/src/migrations/registry.ts.template', 'MIGRATION_SUPPORT_FLOOR');
  const major = constant('packages/spec/src/kernel/protocol-version.ts', 'PROTOCOL_VERSION');
  pages['/docs/protocol-upgrade'] = 'Protocol upgrade guide';
  for (let to = floor + 1; to <= major; to += 1) {
    pages[`/docs/protocol-upgrade/${to}`] = `Protocol ${to - 1} → ${to} upgrade guide`;
  }
  return pages;
}

/** npm's `latest`, read, never typed. */
const npmLatest = () =>
  execFileSync('npm', ['view', '@objectstack/spec', 'dist-tags.latest'], { encoding: 'utf8' }).trim();

/** The release branch on origin, or `undefined` when there is none. Any other failure throws. */
function readReleaseBranch(name) {
  if (!git('ls-remote', '--heads', 'origin', `refs/heads/${name}`)) return undefined;
  git('fetch', '--quiet', '--depth=1', '--no-tags', 'origin', `+refs/heads/${name}:refs/remotes/origin/${name}`);
  const sha = git('rev-parse', `refs/remotes/origin/${name}`).trim();
  return { sha, release: latestReleaseIn(git('show', `${sha}:packages/spec/CHANGELOG.md`)) };
}

/** The released docs as the next build sees them; without a usable branch, no pages. */
const describeReleased = ({ latest, branch, problem }) => ({
  channel: 'released',
  origin: CHANNELS.released.origin,
  release: latest,
  pages: problem ? {} : pagesAt(branch.sha),
});

/** The next docs as the released build sees them. */
const describeNext = () => ({ channel: 'next', origin: CHANNELS.next.origin, pages: pagesAt(MAIN) });

function readRelease() {
  const latest = npmLatest();
  const branch = readReleaseBranch(releaseBranch(latest));
  return { latest, branch, problem: branchProblem({ latest, branch }) };
}

/** What the next build is told, with a warning when its links lose their targets. */
function released() {
  const release = readRelease();
  if (release.problem) {
    console.log(`::warning::Links from the next docs go to the start page of the released docs: ${release.problem}`);
  }
  return { latest: release.latest, other: describeReleased(release) };
}

/** Reads npm and git, and answers for one channel, or throws. */
function plan(channel) {
  // The next site never waits for the released one.
  if (channel === 'next') return { sha: git('rev-parse', MAIN).trim(), ...released() };
  const { latest, branch, problem } = readRelease();
  if (problem) {
    throw new Error(`The released docs are not deployed and ${CHANNELS.released.origin} stays as it is: ${problem}`);
  }
  return { sha: branch.sha, latest, other: describeNext() };
}

async function live(channel, origin) {
  let problem;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, 10_000));
    const answer = await fetch(`${origin}/docs`, { redirect: 'manual' });
    problem = liveProblem({
      channel,
      status: answer.status,
      location: answer.headers.get('location'),
      robots: answer.headers.get('x-robots-tag'),
    });
    if (!problem) {
      console.log(`${origin}/docs answers 200.`);
      return;
    }
  }
  throw new Error(`The deployment succeeded, but ${origin}/docs cannot serve readers: ${problem}`);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { channel: { type: 'string' }, 'other-file': { type: 'string' }, origin: { type: 'string' } },
  });
  const [command] = positionals;
  const { channel } = values;
  if (!Object.hasOwn(CHANNELS, channel ?? '')) throw new Error('docs-channel: --channel must be released or next.');

  if (command === 'live') return live(channel, values.origin ?? CHANNELS[channel].origin);
  if (command !== 'plan' && command !== 'other') throw new Error('docs-channel: the command must be plan, other or live.');
  if (!values['other-file']) throw new Error('docs-channel: --other-file FILE is required.');

  const file = values['other-file'];
  const write = (other) => {
    writeFileSync(file, JSON.stringify(other));
    console.log(`${file}: the ${other.channel} docs, ${Object.keys(other.pages).length} pages.`);
  };
  if (command === 'other') return write(channel === 'next' ? released().other : describeNext());

  refuseRun({ channel, ref: process.env.GITHUB_REF, hasToken: Boolean(process.env.VERCEL_TOKEN) });
  const { sha, latest, other } = plan(channel);
  write(other);
  const answers = Object.entries({ sha, latest, ...CHANNELS[channel], other_file: file })
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
  process.stdout.write(answers);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, answers);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
