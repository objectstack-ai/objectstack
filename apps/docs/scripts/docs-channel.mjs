#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two decisions of `.github/workflows/docs-deploy.yml`. Nothing here deploys.
 *
 *   node scripts/docs-channel.mjs plan
 *   node scripts/docs-channel.mjs live
 *
 * - `plan` says which release the docs site is built from. It exits 1 with the
 *   reason, so the job is red and the live site stays as it was, or prints the
 *   release and the commit of its tag and writes them to `$GITHUB_OUTPUT`. It
 *   never falls back to `main`.
 * - `live` reads the site after a deploy, as a reader without an account.
 *
 * Plain Node with no dependency: `plan` runs before `pnpm install`.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOCS_SITE_ORIGIN } from '../redirects.mjs';
import { sourceRef } from '../source-ref.mjs';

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

/** npm's answer, if it is a release the docs can be about. */
export function stableRelease(latest) {
  if (!/^\d+\.\d+\.\d+$/.test(latest ?? '')) {
    throw new Error(
      `npm serves ${latest ? JSON.stringify(latest) : 'no version'} as latest of @objectstack/spec, expected X.Y.Z, so the docs cannot be matched to a release.`,
    );
  }
  return latest;
}

/** What is wrong with the answer a reader without an account gets, or `undefined`. */
export function liveProblem({ status, location, robots }) {
  if (status !== 200) return `it answers ${status}${location ? ` to ${location}` : ''}, expected 200.`;
  if (/noindex/.test(robots ?? '')) return 'it sends X-Robots-Tag: noindex, so search engines would drop the docs.';
  return undefined;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** npm's `latest`, read, never typed. Asked twice before it counts as no answer. */
function npmAnswer() {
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

/** The commit of a release's tag. */
function releaseCommit(release) {
  const tag = sourceRef('released', release);
  const ref = `refs/tags/${tag}`;
  // Exact name. An annotated tag has a second line, `^{}`, with the commit it points at.
  const named = new Map(git('ls-remote', 'origin', ref, `${ref}^{}`).trim().split('\n').map((line) => line.split('\t').reverse()));
  const commit = named.get(`${ref}^{}`) ?? named.get(ref);
  if (!commit) throw new Error(`npm serves ${release} as latest and there is no tag ${tag} on origin. The release pushes it.`);
  // Hardening. `main`'s history, commits only, goes to a directory of its own.
  const history = mkdtempSync(join(tmpdir(), 'docs-main-'));
  try {
    git('init', '--quiet', '--bare', history);
    const origin = git('remote', 'get-url', 'origin').trim();
    git('-C', history, 'fetch', '--quiet', '--no-tags', '--filter=tree:0', origin, '+refs/heads/main:refs/heads/main');
    if (!git('-C', history, 'rev-list', 'refs/heads/main').split('\n').includes(commit)) {
      throw new Error(`${tag} is at ${commit}, which is not in the history of main.`);
    }
  } finally {
    rmSync(history, { recursive: true, force: true });
  }
  return commit;
}

/** Reads npm and git, and answers with the release to build, or throws. */
function plan() {
  try {
    const release = stableRelease(npmAnswer());
    return { release, commit: releaseCommit(release) };
  } catch (error) {
    throw new Error(`The docs are not deployed and ${DOCS_SITE_ORIGIN} stays as it is: ${error.message}`);
  }
}

async function live() {
  const url = `${DOCS_SITE_ORIGIN}/docs`;
  let problem;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, 10_000));
    const { status, headers } = await fetch(url, { redirect: 'manual' });
    problem = liveProblem({ status, location: headers.get('location'), robots: headers.get('x-robots-tag') });
    if (!problem) return console.log(`${url} answers 200.`);
  }
  throw new Error(`The deployment succeeded, but ${url} cannot serve readers: ${problem}`);
}

async function main() {
  const command = process.argv[2];
  if (command === 'live') return live();
  if (command !== 'plan') throw new Error('docs-channel: the command must be plan or live.');

  refuseRun({ ref: process.env.GITHUB_REF, hasToken: Boolean(process.env.VERCEL_TOKEN) });
  const { release, commit } = plan();
  const answers = `release=${release}\nsha=${commit}\n`;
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
