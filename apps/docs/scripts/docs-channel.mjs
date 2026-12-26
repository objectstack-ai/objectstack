#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The decisions of `.github/workflows/docs-deploy.yml`: what a channel is built
 * from, which address the result goes to, and what the build is told about the
 * other channel. The workflow holds no such rule itself. Nothing here deploys.
 *
 *   node scripts/docs-channel.mjs plan   --channel released|next --other-file FILE
 *   node scripts/docs-channel.mjs tree   --release X.Y.Z
 *   node scripts/docs-channel.mjs verify --release X.Y.Z
 *   node scripts/docs-channel.mjs other  --channel released|next --other-file FILE
 *   node scripts/docs-channel.mjs live   --channel released|next --origin URL
 *
 * - `plan` is what the workflow runs before anything is built. It exits 1 with
 *   the reason, so the job is red and the live site stays as it was, or prints
 *   the answers and writes them to `$GITHUB_OUTPUT`. It never falls back to
 *   `main` for the released site.
 * - `tree` turns a checkout of `main` into the source of the released docs: the
 *   text of the release and the site code of `main`. It replaces files.
 * - `verify` asks of that tree, once it is installed, whether it is the release.
 * - `other` only writes FILE, for a local build that wants the cross-links.
 * - `live` reads the address after a deploy, as a reader without an account.
 *
 * FILE is the build input `OS_DOCS_OTHER_CHANNEL_FILE` (`lib/other-channel.ts`
 * says what the site does with it): the other channel's name, address and page
 * titles, read from git, so no page asks for anything when it is viewed.
 *
 * Plain Node with no dependency: `plan` and `tree` run before `pnpm install`.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { latestReleaseIn } from '../docs-version-inputs.mjs';
import { DOCS_SITE_ORIGIN, NEXT_DOCS_ORIGIN } from '../redirects.mjs';
import { sourceRef } from '../source-ref.mjs';

/** Where each channel is served, and as what kind of deployment of the one Vercel project. */
export const CHANNELS = {
  released: { origin: DOCS_SITE_ORIGIN, target: 'production', prod: '--prod' },
  next: { origin: NEXT_DOCS_ORIGIN, target: 'preview', prod: '' },
};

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
 * Not served, so the frozen install stops and the job is red: an override that
 * reaches the release's specifier but not `main`'s, or the other way round, and
 * one of a dependency that `packages/spec` no longer has on `main`.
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

/** A file of the working tree, from wherever the script is run. */
const inRepository = (file) => join(git('rev-parse', '--show-toplevel').trim(), file);

const warn = (message) => console.log(`::warning::${message}`);

/** The title of each page that `paths` name in a commit, by address. One that cannot be read is left out with a warning. */
function titlesAt(commit, ...paths) {
  const pages = {};
  for (const line of git('grep', '--full-name', '-m1', '-E', '^title:', commit, '--', ...paths).split('\n')) {
    const match = /^[^:]+:([^:]+):title:(.*)$/.exec(line);
    if (!match) continue;
    try {
      pages[pageUrl(match[1])] = yamlScalar(match[2]);
    } catch (error) {
      warn(`The other version of the docs has no link to ${match[1]} (${commit}): ${error.message}.`);
    }
  }
  return pages;
}

/**
 * Every docs page of a commit, address -> title, with the listed files as they
 * are on `main`. A page without a title here loses its link from the other
 * channel, and neither channel stops.
 */
function pagesAt(commit, corrections = []) {
  const pages = titlesAt(commit, ':/content/docs/*.mdx');
  const corrected = corrections.filter((file) => /^content\/docs\/.*\.mdx$/.test(file));
  if (corrected.length > 0) Object.assign(pages, titlesAt(MAIN, ...corrected.map((file) => `:/${file}`)));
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
    fetchRef(ref, ref);
  }
  return ref;
}

/** The next docs as the released build sees them. */
const describeNext = () => ({ channel: 'next', origin: CHANNELS.next.origin, pages: pagesAt(MAIN) });

/**
 * The released docs as the next build sees them. The next site never waits for
 * the released one: without the tag, or without an answer from npm, the links
 * lead to the released start page. The release number is then the one of the
 * tree being built.
 */
function describeReleased() {
  let release;
  let pages = {};
  try {
    release = npmLatest();
    pages = pagesAt(readTag(release), CORRECTIONS[release]);
  } catch (error) {
    warn(`Links from the next docs go to the start page of the released docs: ${error.message}`);
  }
  return {
    channel: 'released',
    origin: CHANNELS.released.origin,
    release: release ?? latestReleaseIn(git('show', `${MAIN}:packages/spec/CHANGELOG.md`)),
    pages,
  };
}

/** Reads npm and git, and answers for one channel, or throws. `release` is empty for the next docs. */
function plan(channel) {
  if (channel === 'next') return { release: '', other: describeReleased() };
  try {
    const release = npmLatest();
    readTag(release);
    return { release, other: describeNext() };
  } catch (error) {
    throw new Error(`The released docs are not deployed and ${CHANNELS.released.origin} stays as it is: ${error.message}`);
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
      'other-file': { type: 'string' },
      origin: { type: 'string' },
      release: { type: 'string' },
    },
  });
  const [command] = positionals;
  if (command === 'tree') return makeTree(values.release);
  if (command === 'verify') return verifyTree(values.release);
  const { channel } = values;
  if (!Object.hasOwn(CHANNELS, channel ?? '')) throw new Error('docs-channel: --channel must be released or next.');

  if (command === 'live') return live(channel, values.origin ?? CHANNELS[channel].origin);
  if (command !== 'plan' && command !== 'other') throw new Error('docs-channel: the command must be plan, tree, verify, other or live.');
  if (!values['other-file']) throw new Error('docs-channel: --other-file FILE is required.');

  const file = values['other-file'];
  const write = (other) => {
    writeFileSync(file, JSON.stringify(other));
    console.log(`${file}: the ${other.channel} docs, ${Object.keys(other.pages).length} pages.`);
  };
  if (command === 'other') return write(channel === 'next' ? describeReleased() : describeNext());

  refuseRun({ ref: process.env.GITHUB_REF, hasToken: Boolean(process.env.VERCEL_TOKEN) });
  const { release, other } = plan(channel);
  write(other);
  const answers = Object.entries({ release, sha: git('rev-parse', 'HEAD').trim(), ...CHANNELS[channel], other_file: file })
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
