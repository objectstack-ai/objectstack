#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The decisions of `.github/workflows/docs-deploy.yml`: which commit a channel
 * builds, whether that commit holds the version npm serves as `latest`, which
 * rules its branch must be under, which address the result goes to, and what the
 * build is told about the other channel. The workflow holds no such rule itself.
 * Nothing here deploys.
 *
 *   node scripts/docs-channel.mjs plan  --channel released|next --other-file FILE
 *   node scripts/docs-channel.mjs check [--commit COMMIT]
 *   node scripts/docs-channel.mjs other --channel released|next --other-file FILE
 *   node scripts/docs-channel.mjs live  --channel released|next --origin URL
 *
 * - `plan` is what the workflow runs before anything is built. It exits 1 with
 *   the reason, so the job is red and the live site stays as it was, or prints
 *   the answers and writes them to `$GITHUB_OUTPUT`. It never falls back to
 *   `main` for the released site.
 * - `check` asks of a local commit (HEAD without one) what `plan` asks of the
 *   release branch, before a pull request to that branch is opened. The rules
 *   of the branch are the one thing only `plan` reads.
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
import { DOCS_SITE_ORIGIN, NEXT_DOCS_ORIGIN } from '../redirects.mjs';
import { sourceBranch } from '../source-branch.mjs';

/** Where each channel is served, and as what kind of deployment of the one Vercel project. */
export const CHANNELS = {
  released: { origin: DOCS_SITE_ORIGIN, target: 'production', prod: '--prod' },
  next: { origin: NEXT_DOCS_ORIGIN, target: 'preview', prod: '' },
};

const ADD_EXCEPTION =
  'Add its host under Deployment Protection Exceptions of the Vercel project (https://vercel.com/d?to=%2F%5Bteam%5D%2F%5Bproject%5D%2Fsettings%2Fdeployment-protection).';

/** A run that may not deploy: any but `main`'s, and one without the token. */
export function refuseRun({ ref, hasToken }) {
  if (ref !== 'refs/heads/main') {
    throw new Error(
      `Docs Deploy publishes the docs site and runs only from main; this run is on ${ref || 'no ref'}. Re-run it with 'main' selected in the branch picker.`,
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
  return sourceBranch('released', latest);
}

const releaseTag = (latest) => `@objectstack/spec@${latest}`;

/** Where a refusal sends its reader. */
const RUNBOOK = 'docs/releases-maintenance.md, "The docs site"';

/**
 * A file the site cannot build two channels without, and the mark that the cut
 * is merged: a release branch starts as the bare tag, and the tag of 19.0.0 is
 * older than this file. `docs-channel.test.mjs` fails if it is moved.
 */
export const TWO_CHANNEL_FILE = 'apps/docs/lib/other-channel.ts';

/**
 * Hardening: what is missing from the rules GitHub applies to a release branch,
 * or `undefined`. `rules` is the answer of `GET /repos/OWNER/REPO/rules/branches/BRANCH`,
 * which lists the rules of the active rulesets only.
 */
export function rulesProblem({ branch, rules }) {
  if (!Array.isArray(rules)) return `GitHub's answer about the rules of ${branch} is not a list of rules.`;
  const has = (type) => rules.some((rule) => rule?.type === type);
  const missing = [];
  // The two settings count only beside the approval they are about, so all three
  // are read from one rule: rulesets add up, and each one answers with its own.
  const approvals = rules
    .filter((rule) => rule?.type === 'pull_request' && rule.parameters?.required_approving_review_count >= 1)
    .map(({ parameters }) => [
      ...(parameters.dismiss_stale_reviews_on_push === true ? [] : ['stale approvals dismissed on a push (dismiss_stale_reviews_on_push)']),
      ...(parameters.require_last_push_approval === true ? [] : ['approval of the most recent push (require_last_push_approval)']),
    ]);
  if (approvals.length === 0) missing.push('a pull request with at least 1 approval (pull_request)');
  else if (approvals.every((lacks) => lacks.length > 0)) missing.push(...approvals[0]);
  if (!has('creation')) missing.push('restricted creations (creation)');
  if (!has('deletion')) missing.push('restricted deletions (deletion)');
  if (!has('non_fast_forward')) missing.push('blocked force pushes (non_fast_forward)');
  if (missing.length === 0) return undefined;
  return `${branch} is not under the rules a release branch needs. Missing: ${missing.join(', ')}. Set the ruleset to Active with the choices of ${RUNBOOK}, "Who may change a release branch".`;
}

/**
 * Why a commit cannot stand for `latest`, or `undefined` when it can.
 *
 * The version number alone does not tell the two apart: between two releases
 * `main` carries the number of the last one. So the commit is also held against
 * the release tag. Its `packages/spec/src` must be the tag's, and it may have no
 * docs page that the tag lacks. A corrected page is neither, and passes. Without
 * `TWO_CHANNEL_FILE` it is the bare tag, whose own site is not the one to show.
 */
export function branchProblem({ latest, branch }) {
  const name = releaseBranch(latest);
  const runbook = `${RUNBOOK}, has the commands.`;
  if (!branch) return `npm serves ${latest} as latest and there is no branch ${name}. A person creates it at the release tag: ${RUNBOOK}, has the steps.`;
  if (branch.release !== latest) {
    return `npm serves ${latest} as latest and ${name} describes ${branch.release ?? 'no release'}. Advance the branch to the release: ${runbook}`;
  }
  if (!branch.twoChannels) {
    return `The cut of ${latest} is not merged yet: ${name} has no ${TWO_CHANNEL_FILE}, so it is still the bare release tag with the site of that day. Merge the pull request that makes the cut: ${runbook}`;
  }
  const wrong = [];
  if (!branch.sameSpec) wrong.push('its packages/spec/src is not the one of the tag');
  const pages = branch.unreleasedPages;
  if (pages.length > 0) {
    wrong.push(`it has ${pages.length} docs page(s) the tag does not have (${pages.slice(0, 3).join(', ')}${pages.length > 3 ? ', ...' : ''})`);
  }
  if (wrong.length > 0) {
    return `${name} does not hold ${latest}. Against the tag ${releaseTag(latest)}, ${wrong.join(', and ')}. That is what a branch looks like that was cut from main, or that main was merged into. Take content/docs and packages/spec from the tag: ${runbook}`;
  }
  return undefined;
}

/** What is wrong with the answer a reader without an account gets, or `undefined`. */
export function liveProblem({ channel, status, location, robots }) {
  if (status >= 300 && status < 400 && /vercel\.com\/sso-api/.test(location ?? '')) {
    return `it asks for a Vercel login. ${ADD_EXCEPTION}`;
  }
  if (status === 401) {
    return `it answers 401, which is a protected deployment too. ${ADD_EXCEPTION}`;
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

/**
 * A one-line YAML scalar, as the pages' `title:` lines write them. Any other
 * shape (a folded title, one with a comment behind it) throws: it is valid
 * YAML, and reading it wrong would print it wrong.
 */
export function yamlScalar(text) {
  const value = text.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) return JSON.parse(value);
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  if (!value || /^["'>|&*!%@`{[#]|: | #/.test(value)) throw new Error(`${value || 'nothing'} is not a one-line title`);
  return value;
}

/** The repository whose branches are read. */
const REPOSITORY = 'objectstack-ai/objectstack';

/** What the next docs are built from. A local run is as fresh as its last `git fetch`. */
const MAIN = 'origin/main';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** One commit is enough on a runner; a full local clone must not be cut short by it. */
const fetchRef = (ref, to) =>
  git(
    'fetch',
    '--quiet',
    '--no-tags',
    ...(git('rev-parse', '--is-shallow-repository').trim() === 'true' ? ['--depth=1'] : []),
    'origin',
    `+${ref}:${to}`,
  );

const warn = (message) => console.log(`::warning::${message}`);

/**
 * Every docs page of a commit, address -> title. A page whose title cannot be
 * read here is left out with a warning: it loses its link from the other
 * channel, and neither channel stops.
 */
function pagesAt(commit) {
  const pages = {};
  for (const line of git('grep', '--full-name', '-m1', '-E', '^title:', commit, '--', ':/content/docs/*.mdx').split('\n')) {
    const match = /^[^:]+:([^:]+):title:(.*)$/.exec(line);
    if (!match) continue;
    try {
      pages[pageUrl(match[1])] = yamlScalar(match[2]);
    } catch (error) {
      warn(`The other version of the docs has no link to ${match[1]} (${commit}): ${error.message}.`);
    }
  }
  // `content/docs/protocol-upgrade/` is generated by the docs build and not in
  // git: an index, and one page per major above the migration support floor.
  const constant = (file, name) => {
    const found = new RegExp(`${name}\\b[^=\\n]*= *'?(\\d+)`).exec(git('show', `${commit}:${file}`));
    if (!found) throw new Error(`${name} was not found in ${file}`);
    return Number(found[1]);
  };
  try {
    const floor = constant('packages/spec/src/migrations/registry.ts.template', 'MIGRATION_SUPPORT_FLOOR');
    const major = constant('packages/spec/src/kernel/protocol-version.ts', 'PROTOCOL_VERSION');
    pages['/docs/protocol-upgrade'] = 'Protocol upgrade guide';
    for (let to = floor + 1; to <= major; to += 1) {
      pages[`/docs/protocol-upgrade/${to}`] = `Protocol ${to - 1} → ${to} upgrade guide`;
    }
  } catch (error) {
    warn(`The other version of the docs has no link to the protocol upgrade pages (${commit}): ${error.message.split('\n')[0]}.`);
  }
  return pages;
}

/** npm's `latest`, read, never typed. Asked twice before it counts as no answer. */
function npmLatest() {
  const ask = () =>
    execFileSync('npm', ['view', '@objectstack/spec', 'dist-tags.latest'], { encoding: 'utf8' }).trim();
  try {
    return ask();
  } catch {
    try {
      return ask();
    } catch (error) {
      throw new Error(`npm did not say what latest of @objectstack/spec is, asked twice (exit ${error.status}).`);
    }
  }
}

/**
 * What `branchProblem` asks about a commit. The number comes first: the tag of a
 * release npm already serves may not be on origin yet.
 */
function describeCommit(commit, latest) {
  const release = latestReleaseIn(git('show', `${commit}:packages/spec/CHANGELOG.md`));
  if (release !== latest) return { release };
  const tag = `refs/tags/${releaseTag(latest)}`;
  if (!git('tag', '--list', releaseTag(latest))) fetchRef(tag, tag);
  const spec = (tree) => git('rev-parse', `${tree}:packages/spec/src`);
  const pages = (tree) =>
    git('ls-tree', '-r', '--name-only', '--full-tree', tree, 'content/docs').split('\n').filter((file) => /\.mdx?$/.test(file));
  const released = new Set(pages(tag));
  return {
    sha: git('rev-parse', `${commit}^{commit}`).trim(),
    release,
    twoChannels: git('ls-tree', '--full-tree', '--name-only', commit, TWO_CHANNEL_FILE) !== '',
    sameSpec: spec(commit) === spec(tag),
    unreleasedPages: pages(commit).filter((file) => !released.has(file)),
  };
}

/** The release branch on origin, or `undefined` when there is none. Any other failure throws. */
function readReleaseBranch(latest) {
  const ref = `refs/heads/${releaseBranch(latest)}`;
  if (!git('ls-remote', '--heads', 'origin', ref)) return undefined;
  const local = ref.replace('refs/heads/', 'refs/remotes/origin/');
  fetchRef(ref, local);
  return describeCommit(local, latest);
}

/**
 * Hardening: throws unless GitHub says that the release branch is under its
 * rules. Reading them needs no more than the job's own token.
 */
function requireRules(branch) {
  let answer;
  try {
    answer = execFileSync('gh', ['api', `repos/${REPOSITORY}/rules/branches/${encodeURIComponent(branch)}?per_page=100`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`GitHub did not say which rules ${branch} is under (${(error.stderr || error.message).trim().split('\n')[0]}).`);
  }
  let rules;
  try {
    rules = JSON.parse(answer);
  } catch {
    // Not JSON is no answer: `rulesProblem` refuses it.
  }
  const problem = rulesProblem({ branch, rules });
  if (problem) throw new Error(problem);
}

function readRelease() {
  const latest = npmLatest();
  const branch = readReleaseBranch(latest);
  return { latest, branch, problem: branchProblem({ latest, branch }) };
}

/** The next docs as the released build sees them. */
const describeNext = () => ({ channel: 'next', origin: CHANNELS.next.origin, pages: pagesAt(MAIN) });

/**
 * The released docs as the next build sees them. The next site never waits for
 * the released one: without a usable branch, or without an answer from npm, the
 * links lead to the released start page. The release number is then the one of
 * the tree being built.
 */
function describeReleased() {
  let release;
  try {
    release = readRelease();
  } catch (error) {
    release = { problem: error.message };
  }
  const { branch, problem } = release;
  if (problem) warn(`Links from the next docs go to the start page of the released docs: ${problem}`);
  return {
    channel: 'released',
    origin: CHANNELS.released.origin,
    release: release.latest ?? latestReleaseIn(git('show', `${MAIN}:packages/spec/CHANGELOG.md`)),
    pages: problem ? {} : pagesAt(branch.sha),
  };
}

/** Reads npm and git, and answers for one channel, or throws. */
function plan(channel) {
  if (channel === 'next') return { sha: git('rev-parse', MAIN).trim(), other: describeReleased() };
  let release;
  try {
    release = readRelease();
    if (release.branch) requireRules(releaseBranch(release.latest));
    if (release.problem) throw new Error(release.problem);
  } catch (error) {
    throw new Error(`The released docs are not deployed and ${CHANNELS.released.origin} stays as it is: ${error.message}`);
  }
  return { sha: release.branch.sha, other: describeNext() };
}

/** `plan`'s question about the release branch, asked of a local commit. */
function check(commit) {
  const latest = npmLatest();
  const problem = branchProblem({ latest, branch: describeCommit(commit, latest) });
  if (problem) throw new Error(problem);
  console.log(`${commit} holds ${latest}: it can be ${releaseBranch(latest)}.`);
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
    options: {
      channel: { type: 'string' },
      commit: { type: 'string' },
      'other-file': { type: 'string' },
      origin: { type: 'string' },
    },
  });
  const [command] = positionals;
  if (command === 'check') return check(values.commit ?? 'HEAD');
  const { channel } = values;
  if (!Object.hasOwn(CHANNELS, channel ?? '')) throw new Error('docs-channel: --channel must be released or next.');

  if (command === 'live') return live(channel, values.origin ?? CHANNELS[channel].origin);
  if (command !== 'plan' && command !== 'other') throw new Error('docs-channel: the command must be plan, check, other or live.');
  if (!values['other-file']) throw new Error('docs-channel: --other-file FILE is required.');

  const file = values['other-file'];
  const write = (other) => {
    writeFileSync(file, JSON.stringify(other));
    console.log(`${file}: the ${other.channel} docs, ${Object.keys(other.pages).length} pages.`);
  };
  if (command === 'other') return write(channel === 'next' ? describeReleased() : describeNext());

  refuseRun({ ref: process.env.GITHUB_REF, hasToken: Boolean(process.env.VERCEL_TOKEN) });
  const { sha, other } = plan(channel);
  write(other);
  const answers = Object.entries({ sha, ...CHANNELS[channel], other_file: file })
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
