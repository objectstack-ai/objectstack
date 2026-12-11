#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// framework-build-base-prune -- which versions of the container package
// ghcr.io/objectstack-ai/framework-build-base the daily prune may delete. The
// planning body of framework-build-base-prune.yml (#38283).
//
//   node scripts/ci/framework-build-base-prune.mjs --versions FILE --release-refs FILE [--out FILE]
//        [--now ISO-8601] [--keep-days N] [--max-delete N]
//   node scripts/ci/framework-build-base-prune.mjs --self-test   # offline, temp-dir fixtures only
//
// ## The rule (maintainer ruling 7303953938 on #38283, 2026-12-01)
//
// framework-build-base.yml publishes one image per push to main, about 0.8 GB
// each with no layer shared between builds. The ruling: keep 14 days; a pinned
// image is kept forever; so is the image of a release commit. A version is
// KEPT when any one of these holds, and deleted only when none does:
//
//   window    created less than --keep-days (14) days before --now
//   pinned    it carries a `pinned-SHA-DIGEST12` tag. framework-build-base.yml
//             writes that tag when a downstream requests the commit (a
//             repository_dispatch) or a dispatch sets `pin: true`; the tag is
//             the durable record that a downstream build depends on the digest
//   release   one of its tags names a commit that a git tag of this repository
//             points at (the --release-refs file is `git ls-remote --tags`)
//   newest    the newest version, whatever its age: the prune never empties
//             the package
//   unknown   a tag of a shape this script does not know (anything but `SHA`,
//             `SHA-DIGEST12` and `pinned-SHA-DIGEST12`). Kept and counted, so
//             a new tag scheme shows up as an unknown count, never as a delete
//
// A version is the registry's unit of deletion: one digest with every tag on
// it. Deleting it takes all its tags. An untagged version (none today: every
// published digest carries its own digest tag) has no pin or release mark, so
// it is judged by age alone.
//
// ## The self-check (the dry run every plan passes before anything is deleted)
//
// The plan is built, then every version on the delete list is judged again by
// an independent check of the four keep reasons. Any disagreement, any row of
// the version list that does not parse, an empty version list, an empty
// release-ref list, or a creation time more than a day in the future REFUSES
// the whole plan: exit 1, and no delete list is written. A wrong read must
// cost a day of retention, never an image a downstream build pins.
//
// At most --max-delete (200) versions are deleted per run, oldest first; the
// rest wait for the next day's run and are counted as deferred. About 99 images
// are published a day, so the cap drains a backlog and bounds what one wrong
// run can take (a deleted version can be restored for 30 days).
//
// ## Inputs
//
//   --versions FILE       JSON Lines, one object per package version:
//                         {"id": N, "name": "sha256:...", "created_at": "...", "tags": [...]}
//                         (the workflow writes it with `gh api --paginate ... --jq`)
//   --release-refs FILE   the output of `git ls-remote --tags URL`
//   --out FILE            the delete list, one version id per line (written
//                         only when the plan passes its self-check)
//   GITHUB_OUTPUT         delete_count, deferred_count, kept_count
//   GITHUB_STEP_SUMMARY   the plan as a table
//
// ## Exit codes
//
//   0  the plan passed its self-check (its delete list may be empty)
//   1  REFUSED: an input could not be read whole, or the self-check failed
//   2  the arguments are malformed
//
// Dependency-free: the workflow runs no `pnpm install`.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';

const DAY_MS = 86_400_000;
const DEFAULT_KEEP_DAYS = 14;
const DEFAULT_MAX_DELETE = 200;
const FUTURE_SKEW_MS = DAY_MS;

const SHA = '[0-9a-f]{40}';
const D12 = '[0-9a-f]{12}';
const TAG_SHAPES = [
  { kind: 'sha', re: new RegExp(`^(${SHA})$`) },
  { kind: 'digest', re: new RegExp(`^(${SHA})-${D12}$`) },
  { kind: 'pinned', re: new RegExp(`^pinned-(${SHA})-${D12}$`) },
];
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** `{kind, sha}` for a known tag shape, `null` for anything else. */
export function readTag(tag) {
  for (const { kind, re } of TAG_SHAPES) {
    const m = re.exec(tag);
    if (m) return { kind, sha: m[1] };
  }
  return null;
}

/**
 * Parse the JSON Lines version list. Returns `{ ok: true, versions }` or
 * `{ ok: false, why }`; never throws.
 */
export function parseVersions(text) {
  const versions = [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      return { ok: false, why: `version line ${i + 1} is not JSON` };
    }
    const created = Date.parse(v?.created_at);
    if (!Number.isSafeInteger(v?.id) || v.id <= 0) return { ok: false, why: `version line ${i + 1} has no numeric id` };
    if (typeof v.name !== 'string' || !DIGEST.test(v.name)) return { ok: false, why: `version ${v.id} is not named by a digest` };
    if (!Number.isFinite(created)) return { ok: false, why: `version ${v.id} has no readable created_at` };
    // The API answers `tags: []` for an untagged version; null is read the same.
    const tags = v.tags ?? [];
    if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) return { ok: false, why: `version ${v.id} has a tags field that is not a list of strings` };
    versions.push({ id: v.id, digest: v.name, created, tags });
  }
  if (versions.length === 0) return { ok: false, why: 'the version list is empty: an unread list, not a package with no images' };
  const ids = new Set(versions.map((v) => v.id));
  if (ids.size !== versions.length) return { ok: false, why: 'the version list repeats an id: a page was read twice' };
  return { ok: true, versions };
}

/**
 * The commits a git tag points at, from `git ls-remote --tags` output. An
 * annotated tag lists the tag object and, on its `^{}` line, the commit; both
 * are taken, since a tag object's sha never names an image.
 */
export function parseReleaseRefs(text) {
  const shas = new Set();
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{40})\trefs\/tags\/\S+$/.exec(line.trim());
    if (m) shas.add(m[1]);
  }
  if (shas.size === 0) return { ok: false, why: 'the release-ref list names no tag: an unread list, not a repository without releases' };
  return { ok: true, shas };
}

/** Every reason to keep one version, in a fixed order; empty = delete. */
function keepReasons(v, { now, keepMs, releases, newestId }) {
  const reasons = [];
  const read = v.tags.map(readTag);
  if (now - v.created < keepMs) reasons.push('window');
  if (read.some((t) => t?.kind === 'pinned')) reasons.push('pinned');
  if (read.some((t) => t && releases.has(t.sha))) reasons.push('release');
  if (v.id === newestId) reasons.push('newest');
  if (read.some((t) => t === null)) reasons.push('unknown');
  return reasons;
}

/**
 * The plan, as a pure function of its inputs.
 *
 * @returns {{ ok: true, remove: object[], deferred: object[], kept: object[], counts: object } | { ok: false, why: string }}
 */
export function plan({ versions, releases, now, keepDays = DEFAULT_KEEP_DAYS, maxDelete = DEFAULT_MAX_DELETE }) {
  const keepMs = keepDays * DAY_MS;
  const future = versions.find((v) => v.created - now > FUTURE_SKEW_MS);
  if (future) return { ok: false, why: `version ${future.id} was created after --now by more than a day: the clock or the list is wrong` };

  const newestId = [...versions].sort((a, b) => b.created - a.created || b.id - a.id)[0].id;
  const ctx = { now, keepMs, releases, newestId };
  const kept = [];
  const candidates = [];
  for (const v of versions) {
    const reasons = keepReasons(v, ctx);
    (reasons.length ? kept : candidates).push({ ...v, reasons });
  }
  candidates.sort((a, b) => a.created - b.created || a.id - b.id);
  const remove = candidates.slice(0, maxDelete);
  const deferred = candidates.slice(maxDelete);

  const why = selfCheck({ remove, deferred, kept, total: versions.length, releases, now, keepDays, newestId });
  if (why) return { ok: false, why: `self-check: ${why}` };

  const counts = { window: 0, pinned: 0, release: 0, newest: 0, unknown: 0 };
  for (const v of kept) for (const r of v.reasons) counts[r] += 1;
  return { ok: true, remove, deferred, kept, counts };
}

/**
 * The self-check: each version on the delete list judged again, without
 * keepReasons, from its raw tags. Returns the first disagreement, or null.
 * Exported so the self-test can hand it a forged delete list per keep reason.
 */
export function selfCheck({ remove, deferred, kept, total, releases, now, keepDays, newestId }) {
  for (const v of remove) {
    const on = `version ${v.id} (${v.digest}) is on the delete list but`;
    if (now - v.created < keepDays * DAY_MS) return `${on} is younger than ${keepDays} days`;
    if (v.id === newestId) return `${on} is the newest version`;
    for (const tag of v.tags) {
      if (tag.startsWith('pinned-')) return `${on} carries the pin tag ${tag}`;
      const sha = /^[0-9a-f]{40}/.exec(tag)?.[0];
      if (!sha || readTag(tag) === null) return `${on} carries the tag ${tag}, of no known shape`;
      if (releases.has(sha)) return `${on} names the release commit ${sha}`;
    }
  }
  if (remove.length + deferred.length + kept.length !== total) return 'the plan does not account for every version';
  if (kept.length === 0) return 'the plan keeps nothing';
  return null;
}

function parseArgs(argv) {
  const out = { keepDays: DEFAULT_KEEP_DAYS, maxDelete: DEFAULT_MAX_DELETE };
  const names = { '--versions': 'versions', '--release-refs': 'releaseRefs', '--out': 'out', '--now': 'now', '--keep-days': 'keepDays', '--max-delete': 'maxDelete' };
  for (let i = 0; i < argv.length; i += 1) {
    const key = names[argv[i]];
    if (!key || argv[i + 1] === undefined) return { error: `unknown or incomplete argument ${JSON.stringify(argv[i])}` };
    out[key] = argv[i + 1];
    i += 1;
  }
  if (!out.versions || !out.releaseRefs) return { error: '--versions and --release-refs are required' };
  for (const k of ['keepDays', 'maxDelete']) {
    const n = Number(out[k]);
    if (!Number.isSafeInteger(n) || n < 1) return { error: `--${k === 'keepDays' ? 'keep-days' : 'max-delete'} must be a whole number of at least 1` };
    out[k] = n;
  }
  if (out.now !== undefined) {
    const t = Date.parse(out.now);
    if (!Number.isFinite(t)) return { error: `--now ${JSON.stringify(out.now)} is not a date` };
    out.now = t;
  }
  return out;
}

const shortOf = (v) => {
  const sha = v.tags.map(readTag).find((t) => t)?.sha;
  return sha ? sha.slice(0, 12) : '(untagged)';
};
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The CLI, with its environment and output sinks injectable. Returns the exit code. */
export function run(argv, env = process.env, out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s)) {
  const args = parseArgs(argv);
  if (args.error) {
    err(`framework-build-base-prune: ${args.error}\nusage: node scripts/ci/framework-build-base-prune.mjs --versions FILE --release-refs FILE [--out FILE] [--now ISO] [--keep-days N] [--max-delete N]\n`);
    return 2;
  }
  const refuse = (why) => {
    out(`::error::framework-build-base prune REFUSED, nothing is deleted: ${why}\n`);
    if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `### framework-build-base prune: REFUSED\n\nNothing is deleted. ${why}\n`);
    return 1;
  };
  let versionsText;
  let refsText;
  try {
    versionsText = fs.readFileSync(args.versions, 'utf8');
    refsText = fs.readFileSync(args.releaseRefs, 'utf8');
  } catch (e) {
    return refuse(`an input file cannot be read (${e.code ?? e.message})`);
  }
  const versions = parseVersions(versionsText);
  if (!versions.ok) return refuse(versions.why);
  const releases = parseReleaseRefs(refsText);
  if (!releases.ok) return refuse(releases.why);

  const now = args.now ?? Date.now();
  const p = plan({ versions: versions.versions, releases: releases.shas, now, keepDays: args.keepDays, maxDelete: args.maxDelete });
  if (!p.ok) return refuse(p.why);

  if (args.out) fs.writeFileSync(args.out, p.remove.map((v) => `${v.id}\n`).join(''));
  const lines = [`delete_count=${p.remove.length}`, `deferred_count=${p.deferred.length}`, `kept_count=${p.kept.length}`];
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);

  const c = p.counts;
  const head =
    `${versions.versions.length} versions read; delete ${p.remove.length}, deferred to the next run ${p.deferred.length} (cap ${args.maxDelete}), ` +
    `keep ${p.kept.length} (window ${c.window}, pinned ${c.pinned}, release ${c.release}, newest ${c.newest}, unknown tag ${c.unknown}; a version can have several reasons)`;
  out(`${c.unknown ? '::warning::' : ''}framework-build-base prune plan (self-check passed, ${args.keepDays}-day window): ${head}\n`);
  if (env.GITHUB_STEP_SUMMARY) {
    const rows = p.remove.map((v) => `| ${v.id} | \`${shortOf(v)}\` | \`${v.digest.slice(7, 19)}\` | ${dayOf(v.created)} |`);
    fs.appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `### framework-build-base prune plan (self-check passed)\n\n${head}.\n\n` +
        (rows.length ? `| version id | commit | digest | created |\n|---|---|---|---|\n${rows.join('\n')}\n` : 'Nothing to delete.\n'),
    );
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Self-test. Every row drives the real CLI in a child process with fixture
// files and throwaway $GITHUB_OUTPUT / $GITHUB_STEP_SUMMARY, so the parse, the
// plan, the self-check and the output format are all covered.
// ---------------------------------------------------------------------------

const NOW = '2026-12-11T12:00:00Z';
const ago = (days) => new Date(Date.parse(NOW) - days * DAY_MS).toISOString();
const sha = (n) => n.toString(16).padStart(40, '0').replace(/^0/, 'a');
const dig = (n) => `sha256:${n.toString(16).padStart(64, '0')}`;
const ver = (id, days, tags) => ({ id, name: dig(id), created_at: ago(days), tags });
const pub = (id, days, extra = []) => ver(id, days, [sha(id), `${sha(id)}-${dig(id).slice(7, 19)}`, ...extra]);
const REFS = `${'b'.repeat(40)}\trefs/tags/v0.1.0\n${sha(3)}\trefs/tags/@objectstack/spec@19.0.0^{}\n`;

const SELF_TEST_CASES = [
  {
    label: 'an unpinned image older than the window is deleted, a younger one is kept',
    versions: [pub(1, 20), pub(2, 3)],
    expect: { remove: [1], kept: 1 },
  },
  {
    label: 'a pinned image is kept at any age',
    versions: [pub(1, 400, [`pinned-${sha(1)}-${dig(1).slice(7, 19)}`]), pub(2, 1)],
    expect: { remove: [], kept: 2 },
  },
  {
    label: 'the image of a release commit is kept at any age, annotated tag or not',
    versions: [pub(3, 90), ver(4, 90, ['b'.repeat(40)]), pub(5, 1)],
    expect: { remove: [], kept: 3 },
  },
  {
    label: 'the newest image is kept even when it is older than the window',
    versions: [pub(1, 40), pub(2, 30)],
    expect: { remove: [1], kept: 1 },
  },
  {
    label: 'a tag of an unknown shape keeps its version and warns',
    versions: [pub(1, 40, ['latest']), pub(2, 1)],
    expect: { remove: [], kept: 2, warns: true },
  },
  {
    label: 'an untagged version is judged by age alone',
    versions: [ver(1, 40, []), ver(6, 40, null), pub(2, 1)],
    expect: { remove: [1, 6], kept: 1 },
  },
  {
    label: 'the cap deletes the oldest first and defers the rest',
    versions: [pub(1, 30), pub(2, 50), pub(7, 40), pub(8, 1)],
    maxDelete: 2,
    expect: { remove: [2, 7], deferred: 1, kept: 1 },
  },
  {
    label: 'exactly 14 days old is outside the window',
    versions: [pub(1, 14), pub(2, 13.9), pub(8, 0)],
    expect: { remove: [1], kept: 2 },
  },
  {
    label: 'an empty version list is refused, not read as nothing to keep',
    versions: [],
    refused: true,
  },
  {
    label: 'an unreadable version line refuses the whole plan',
    versionsText: `${JSON.stringify(pub(1, 40))}\n{"id": 2, "name": "sha256:abc", "created_at": "x", "tags": []}\n`,
    refused: true,
  },
  {
    label: 'a repeated version id (a page read twice) is refused',
    versions: [pub(1, 40), pub(1, 40), pub(2, 1)],
    refused: true,
  },
  {
    label: 'an empty release-ref list is refused',
    versions: [pub(1, 40), pub(2, 1)],
    refs: '',
    refused: true,
  },
  {
    label: 'a creation time more than a day after now is refused',
    versions: [pub(1, 40), pub(2, -2)],
    refused: true,
  },
  {
    label: 'malformed arguments exit 2 and write no delete list',
    versions: [pub(1, 40), pub(2, 1)],
    maxDelete: 0,
    exitCode: 2,
  },
];

const SELF_TEST_BATTERIES = Object.freeze(Object.fromEntries(SELF_TEST_CASES.map((c) => [c.label, 1])));
// Deleting a case deletes its roster entry too; the floor is what notices.
const SELF_TEST_BATTERY_FLOOR = 14;

let selfTestReachedVerdict = false;

function selfTest() {
  const failures = [];
  const self = fileURLToPath(import.meta.url);
  const quote = (s) => s.split('\n').map((l) => `      ${l}`).join('\n');
  let runs = 0;

  for (const c of SELF_TEST_CASES) {
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'framework-build-base-prune-'));
    const fail = (m) => failures.push(`${c.label}: ${m}`);
    try {
      const file = (name, text) => {
        const p = path.join(dir, name);
        fs.writeFileSync(p, text);
        return p;
      };
      const versions = file('versions.jsonl', c.versionsText ?? (c.versions ?? []).map((v) => JSON.stringify(v)).join('\n'));
      const refs = file('refs.txt', c.refs ?? REFS);
      const outFile = path.join(dir, 'delete-ids');
      const env = { PATH: process.env.PATH ?? '', GITHUB_OUTPUT: path.join(dir, 'output'), GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
      const argv = [self, '--versions', versions, '--release-refs', refs, '--out', outFile, '--now', NOW];
      if (c.maxDelete !== undefined) argv.push('--max-delete', String(c.maxDelete));
      const r = spawnSync(process.execPath, argv, { encoding: 'utf8', env });
      runs += 1;
      const deleteList = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : null;

      if (c.exitCode !== undefined || c.refused) {
        const want = c.exitCode ?? 1;
        if (r.status !== want) fail(`exit ${r.status}, expected ${want}\n${quote(r.stdout + r.stderr)}`);
        if (deleteList !== null) fail('a refusal must write no delete list');
        if (c.refused && !r.stdout.includes('REFUSED')) fail(`no REFUSED line\n${quote(r.stdout)}`);
        continue;
      }
      if (r.status !== 0) {
        fail(`exit ${r.status}\n${quote(r.stdout + r.stderr)}`);
        continue;
      }
      const got = (deleteList ?? '').split('\n').filter(Boolean).map(Number);
      if (JSON.stringify(got) !== JSON.stringify(c.expect.remove)) fail(`deleted ${JSON.stringify(got)}, expected ${JSON.stringify(c.expect.remove)}`);
      const o = fs.readFileSync(env.GITHUB_OUTPUT, 'utf8');
      if (!o.includes(`kept_count=${c.expect.kept}\n`)) fail(`outputs ${JSON.stringify(o)}, expected kept_count=${c.expect.kept}`);
      if (!o.includes(`deferred_count=${c.expect.deferred ?? 0}\n`)) fail(`outputs ${JSON.stringify(o)}, expected deferred_count=${c.expect.deferred ?? 0}`);
      const warned = r.stdout.split('\n').some((l) => l.startsWith('::warning::'));
      if (warned !== Boolean(c.expect.warns)) fail(`${c.expect.warns ? 'expected' : 'did not expect'} a ::warning:: line\n${quote(r.stdout)}`);
      if (!fs.readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').includes('self-check passed')) fail('no step summary');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // The self-check itself, handed a forged delete list per keep reason: a
  // planner bug that put a kept version there must be refused, not deleted.
  {
    const row = (v) => ({ id: v.id, digest: v.name, created: Date.parse(v.created_at), tags: v.tags ?? [] });
    const base = { deferred: [], releases: new Set([sha(3)]), now: Date.parse(NOW), keepDays: 14, newestId: 9 };
    const keeper = row(pub(9, 0));
    const forged = {
      window: row(pub(1, 3)),
      newest: row(pub(9, 40)),
      pinned: row(pub(1, 40, [`pinned-${sha(1)}-${dig(1).slice(7, 19)}`])),
      release: row(pub(3, 40)),
      unknown: row(pub(1, 40, ['latest'])),
    };
    const named = { window: 'younger than', newest: 'the newest version', pinned: 'the pin tag', release: 'the release commit', unknown: 'of no known shape' };
    for (const [reason, v] of Object.entries(forged)) {
      const why = selfCheck({ ...base, remove: [v], kept: [keeper], total: 2 });
      if (!why?.includes(named[reason])) failures.push(`self-check: a forged delete list holding a ${reason} version answered ${JSON.stringify(why)}, not a refusal naming "${named[reason]}"`);
    }
    if (selfCheck({ ...base, remove: [row(pub(1, 40))], kept: [keeper], total: 2 }) !== null) failures.push('self-check: control (an unpinned old image) was refused');
    if (!selfCheck({ ...base, remove: [row(pub(1, 40))], kept: [], total: 1 })) failures.push('self-check: a plan that keeps nothing passed');
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) failures.push(`${declared.length} cases, below the pinned floor of ${SELF_TEST_BATTERY_FLOOR}`);

  if (failures.length > 0) {
    console.error(`✗ framework-build-base-prune --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ framework-build-base-prune --self-test: ${SELF_TEST_CASES.length} cases, ${runs} CLI runs against fixture files.`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    selfTest();
    if (!selfTestReachedVerdict) {
      console.error('\n✗ framework-build-base-prune self-test: selfTest() returned without reaching its verdict.\n');
      process.exit(1);
    }
  } else {
    process.exit(run(process.argv.slice(2)));
  }
}
