#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The decisions of `.github/workflows/docs-deploy.yml`: which release the docs
 * site is built from, and whether the tree to build is that release. The workflow
 * holds no such rule itself. Nothing here deploys.
 *
 *   node scripts/docs-channel.mjs plan
 *   node scripts/docs-channel.mjs tree   --release X.Y.Z
 *   node scripts/docs-channel.mjs verify --release X.Y.Z
 *   node scripts/docs-channel.mjs live
 *
 * - `plan` is what the workflow runs before anything is built. It exits 1 with
 *   the reason, so the job is red and the live site stays as it was, or prints
 *   the release and writes it to `$GITHUB_OUTPUT`. It never falls back to `main`.
 * - `tree` turns a checkout of `main` into the source of the site: the text of
 *   the release and the site code of `main`. It replaces files.
 * - `verify` asks of that tree, once it is installed, whether it is the release.
 * - `live` reads the site after a deploy, as a reader without an account.
 *
 * Plain Node with no dependency: `plan` and `tree` run before `pnpm install`.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { latestReleaseIn } from '../docs-version-inputs.mjs';
import { DOCS_SITE_ORIGIN } from '../redirects.mjs';
import { sourceRef } from '../source-ref.mjs';

/**
 * Corrections: files the released docs take from `main` instead of the release
 * tag, by release. How to correct a page before the next release: merge it on
 * `main`, then list it here, only if ALL of its text is true for the release. A
 * listed file is not frozen: it follows `main` until the next release, so remove
 * the entry before text about that release lands in it. An entry for any other
 * release than npm's `latest` does nothing.
 */
export const CORRECTIONS = {
  // The tag's upgrade pages say that they are built from `main`.
  '19.0.0': ['packages/spec/scripts/lib/upgrade-guide-docs.ts'],
};

/** What the released docs take from the tag. Everything else is `main`'s. */
const RELEASE_TEXT = [':/content/docs', ':/packages/spec'];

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

/**
 * `main`'s lockfile, with the release's entry for `packages/spec`.
 *
 * Once a dependency of `packages/spec` has moved on `main`, `main`'s lockfile and
 * the tag's `package.json` disagree, and `pnpm install --frozen-lockfile` stops.
 * The tag's own entry brings the versions the release was built with, and the
 * packages only the tag's lockfile names come with it. A dependency whose
 * specifier on `main` is the value of an override in `pnpm-workspace.yaml` stays
 * `main`'s, because pnpm applies the override to the tag's `package.json` too.
 * Nothing is resolved anew: each version installed is one that a lockfile of this
 * repository names.
 *
 * Not served, so the frozen install stops and the job is red:
 * - an override that reaches the release's specifier but not `main`'s, unless
 *   `main`'s specifier is the override's value;
 * - one that reaches `main`'s specifier but not the release's;
 * - one that reaches neither, while its value is `main`'s new specifier;
 * - one of a dependency that `packages/spec` no longer has on `main`.
 */
export function releaseLockfile(main, tag) {
  const spec = '  packages/spec:';
  const sections = (text) => text.split(/^(?=(?:importers|packages|snapshots):$)/m);
  const entries = (section) =>
    new Map(section.split(/^(?=  \S)/m).slice(1).map((entry) => [entry.split('\n', 1)[0].replace(/ \{\}$/, ''), entry]));
  /** A key both lockfiles have keeps `main`'s entry, so every other package installs as on `main`. */
  const union = (ours, theirs) => {
    const known = entries(ours);
    return ours + [...entries(theirs)].filter(([key]) => !known.has(key)).map(([, entry]) => entry).join('');
  };
  const [head, importers, packages, snapshots] = sections(main);
  const [tagHead, tagImporters, tagPackages, tagSnapshots] = sections(tag);
  const [ours, theirs] = [importers, tagImporters].map((section) => entries(section).get(spec));
  if (ours === theirs) return main;
  if (head.split('\n', 1)[0] !== tagHead.split('\n', 1)[0]) {
    throw new Error("the dependencies of packages/spec moved on main, and main's pnpm-lock.yaml has another format than the release's.");
  }
  const overrides = new Set([...head.matchAll(/^  '?(@?[^@'>:\s]+)(?:@[^'\n]*)?'?: (.+)$/gm)].map(([, name, value]) => `${name}: ${value}`));
  const dependencies = (importer) => new Map([...importer.matchAll(/^ {6}'?([^'\s]+?)'?:\n(?: {8}.*\n)+/gm)].map(([text, name]) => [name, text]));
  let merged = theirs;
  for (const [name, text] of dependencies(theirs)) {
    const mains = dependencies(ours).get(name);
    if (overrides.has(`${name}: ${/ specifier: (.+)/.exec(mains)?.[1]}`)) merged = merged.replace(text, () => mains);
  }
  return [head, importers.replace(ours, () => merged), union(packages, tagPackages), union(snapshots, tagSnapshots)].join('');
}

/** What is wrong with the answer a reader without an account gets, or `undefined`. */
export function liveProblem({ status, location, robots }) {
  if (status !== 200) return `it answers ${status}${location ? ` to ${location}` : ''}, expected 200.`;
  if (/noindex/.test(robots ?? '')) return 'it sends X-Robots-Tag: noindex, so search engines would drop the docs.';
  return undefined;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** A file of the working tree, from wherever the script is run. */
const inRepository = (file) => join(git('rev-parse', '--show-toplevel').trim(), file);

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

const npmLatest = () => stableRelease(npmAnswer());

/** The tag of a release, fetched. A checkout of `main` does not come with it. */
function readTag(release) {
  const tag = sourceRef('released', release);
  const ref = `refs/tags/${tag}`;
  if (!git('tag', '--list', tag)) {
    if (!git('ls-remote', '--tags', 'origin', ref)) {
      throw new Error(`npm serves ${release} as latest and there is no tag ${tag} on origin. The release pushes it.`);
    }
    // One commit is enough on a runner; a full local clone must not be cut short by it.
    const depth = git('rev-parse', '--is-shallow-repository').trim() === 'true' ? ['--depth=1'] : [];
    git('fetch', '--quiet', '--no-tags', ...depth, 'origin', `+${ref}:${ref}`);
  }
  return ref;
}

/**
 * Hardening: throws unless the commit of `tag` is in the history of `main`. The
 * checkout has one commit and has to stay that way for the steps that follow, so
 * the history, commits only, goes to a directory of its own.
 */
function requireOnMain(tag) {
  const history = mkdtempSync(join(tmpdir(), 'docs-main-'));
  try {
    git('init', '--quiet', '--bare', history);
    const origin = git('remote', 'get-url', 'origin').trim();
    git('-C', history, 'fetch', '--quiet', '--no-tags', '--filter=tree:0', origin, '+refs/heads/main:refs/heads/main');
    const commit = git('rev-parse', `${tag}^{commit}`).trim();
    if (!git('-C', history, 'rev-list', 'refs/heads/main').split('\n').includes(commit)) {
      throw new Error(`${tag} is at ${commit}, which is not in the history of main.`);
    }
  } finally {
    rmSync(history, { recursive: true, force: true });
  }
}

/** Reads npm and git, and answers with the release to build, or throws. */
function plan() {
  try {
    const release = npmLatest();
    requireOnMain(readTag(release));
    return release;
  } catch (error) {
    throw new Error(`The docs are not deployed and ${DOCS_SITE_ORIGIN} stays as it is: ${error.message}`);
  }
}

/**
 * `main`'s checkout -> the source of the released docs, in the working tree.
 *
 * HEAD goes to the tag as well. The spec build compares the tree with the commit
 * it forked from, and beside `main`'s commit the tag's `packages/spec` reads as
 * one that deleted every schema `main` added since.
 */
function makeTree(release) {
  if (git('status', '--porcelain')) throw new Error('docs-channel: tree replaces files, and this checkout has changes. Commit them first.');
  const tag = readTag(release);
  const corrections = (CORRECTIONS[release] ?? []).map((file) => `:(top,exclude)${file}`);
  git('restore', `--source=${tag}`, '--staged', '--worktree', '--', ...RELEASE_TEXT, ...corrections);
  const lockfile = inRepository('pnpm-lock.yaml');
  writeFileSync(lockfile, releaseLockfile(readFileSync(lockfile, 'utf8'), git('show', `${tag}:pnpm-lock.yaml`)));
  git('update-ref', '--no-deref', 'HEAD', `${tag}^{commit}`);
  console.log(`The tree is ${sourceRef('released', release)} for content/docs and packages/spec, and main for the rest.`);
}

/** Throws unless the working tree is the release, but for the files that CORRECTIONS lists. */
function verifyTree(release) {
  const tag = readTag(release);
  const number = latestReleaseIn(readFileSync(inRepository('packages/spec/CHANGELOG.md'), 'utf8'));
  if (number !== release) throw new Error(`The tree to build describes ${number ?? 'no release'}, not ${release}. Nothing is deployed.`);
  const listed = new Set(CORRECTIONS[release]);
  const changed = [
    ...git('diff', '--name-only', '--no-renames', tag, '--', ...RELEASE_TEXT).split('\n'),
    ...git('ls-files', '--others', '--exclude-standard', '--full-name', '--', ...RELEASE_TEXT).split('\n'),
  ].filter((file) => file && !listed.has(file));
  if (changed.length > 0) {
    throw new Error(
      `The tree to build is not ${release}: ${changed.length} file(s) are not the tag's (${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ', ...' : ''}). Nothing is deployed.`,
    );
  }
  console.log(`The tree is ${release}: content/docs and packages/spec are the tag's, but for ${listed.size} listed correction(s).`);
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
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { release: { type: 'string' } } });
  const [command] = positionals;
  if (command === 'tree') return makeTree(values.release);
  if (command === 'verify') return verifyTree(values.release);
  if (command === 'live') return live();
  if (command !== 'plan') throw new Error('docs-channel: the command must be plan, tree, verify or live.');

  refuseRun({ ref: process.env.GITHUB_REF, hasToken: Boolean(process.env.VERCEL_TOKEN) });
  const answers = `release=${plan()}\nsha=${git('rev-parse', 'HEAD').trim()}\n`;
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
