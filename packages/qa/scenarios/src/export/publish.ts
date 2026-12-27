// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `gallery-publish` — each app of a gallery checkout, published to the
 * ObjectOS Cloud marketplace as a template a customer installs to try (the
 * unmanaged copy the export wrote, `trial-package.ts`). The CLI is
 * `publish-cli.ts`; the published bin reaches it through `check-cli.ts`.
 *
 * For each app `index.json` lists, in id order:
 *
 *   1. The version is the app's `framework.version` (the `@objectstack/spec`
 *      its project pins, a stable `MAJOR.MINOR.PATCH`), so each framework
 *      release yields a new snapshot of the app. The package id is
 *      `<--id-prefix>.<id>` with `_` spelled `-` ({@link manifestIdOf}),
 *      checked against the spec's own `manifestId` rule before anything runs.
 *   2. Skip when the marketplace catalog already serves that version
 *      (`GET /api/v1/marketplace/packages/:id`, which lists the APPROVED
 *      versions of a listed package): nothing is built or sent.
 *   3. Otherwise, before any gallery code runs, `@objectstack/cli@<version>` is
 *      installed once per version with `--ignore-scripts` into the CLI
 *      directory, apart from the work directory, and its tree is fingerprinted
 *      ({@link treeDigest}). Then `apps/<id>/source` is copied into the work
 *      directory (the gallery checkout is never written) and built there with
 *      the project's own installed CLI, run by path: `npm install
 *      --include=dev`, then `node node_modules/@objectstack/cli/bin/run.js
 *      build` (⛔ never `npx`, which fetches and runs a package it cannot find
 *      locally). The work copy's listing file is then given the Beta marker
 *      ({@link markListingBeta}). Last, the CLI the gallery did not install, checked against
 *      its fingerprint, runs `package publish --submit` with the listing
 *      metadata ({@link publishArgv}).
 *   4. The publish answer decides ({@link classifyPublish}): exit 0 is
 *      published; the control plane's duplicate-version refusal is a skip; an
 *      icon upload refused is a failure that names it; anything else is a
 *      failure with the command's last lines.
 *
 * ## How an existing version is reported, read from the code, not guessed
 *
 * The control plane keeps no owner-scoped read of a package's versions. Its
 * version door (`POST /api/v1/cloud/packages/:id/versions`, cloud
 * `packages/service-cloud/src/routes/package-publish.ts`) looks the pair
 * `(package_id, version)` up before any write and answers `409` with
 * `Version 'V' already exists for package 'ID'. Bump the version and retry.`
 * in its `fail()` envelope (`error.message`). `os package publish`
 * (`packages/cli/src/commands/package/publish.ts`, the `!verRes.ok` branch)
 * prints that as `Publish version failed (409): <message>` and exits 1, after
 * its step 1 package upsert, which rewrites the package's listing fields
 * (README, description, icon, licence, homepage, visibility, maturity) from this run's
 * values even though the version is skipped. Only that sentence, for this
 * version of this package, is a skip; any other 409 (the hosted schema
 * upgrade stop is a 409 too, only with `--install`, which this command never
 * passes) is a failure. The catalog read of step 2 sees approved versions of a
 * listed package only, and the control plane's duplicate lookup reads no
 * status, so a version in review, approved but unlisted, or rejected reaches
 * the publish and is skipped on its 409, named as such.
 *
 * ## Credentials
 *
 * The API key is read from `OS_CLOUD_API_KEY` and nowhere else — never from a
 * file in the gallery, never from `~/.objectstack/cloud.json`. A missing key
 * refuses the whole run before any network call or child process
 * ({@link PublishRefusal}). The key is never on an argv and never in the
 * environment of the CLI install, the gallery's `npm install` or its build,
 * which get an allowlisted environment ({@link TOOL_ENV}). It reaches the
 * publish child only, whose environment is `PATH`, a fresh `HOME`, the key,
 * `OS_CLOUD_URL` pinned to the control plane the catalog was read from, and
 * `OS_ORG_ID` when set (no `NODE_OPTIONS`, no `npm_config_*`), and whose
 * script is the CLI installed with `--ignore-scripts` outside the work
 * directory before any gallery code ran, refused when its tree changed since.
 * Each child runs in its own process group, killed when the child exits, so a
 * process the install or build left running does not outlive it.
 *
 * ⛔ This is not a sandbox: code in a gallery app or its dependencies can
 * obtain the key. The install and the build run that code as the same user,
 * with the same file system as the keyed publish: a rewrite of the CLI
 * directory is caught by the fingerprint, but code that escapes its process
 * group, or reads what the user can read, is not stopped and can read the
 * key. Run the command where the key is the only secret. A runner thrown away
 * after the job does not protect the key; it only keeps one run from
 * tampering with the next run's CLI install.
 * The key is replaced in every line of child output this command keeps.
 *
 * ## The Beta marker
 *
 * Every listing is published with `maturity: 'beta'`: gallery templates are
 * listed publicly, but they are not mature yet, and a customer who finds one
 * is told so. `os package publish` has no flag for it: it reads the key from
 * `objectstack.manifest.json` in its working directory only, so the key is
 * written there, in the work copy, after the build and whatever the source
 * declared. The CLI treats a file that is missing or that it cannot parse as
 * no file at all and publishes without the marker, so such a file fails the
 * app here, before anything runs with the key.
 *
 * ## The trial note
 *
 * A scheduled flow does not run on a Free-plan trial (a managed install on a
 * Free environment answers `installed__scheduled_flows_not_armed`). When the
 * build declares one, counted with the spec's `resolveFlowTriggerKind` as the
 * control plane counts them (`schedule` and `time_relative`, cloud
 * `package-install/plan-capabilities.ts` `declaredScheduledFlowCount`), the
 * listing description and README say so. The count needs the build, so a dry
 * run cannot state it and says that instead.
 *
 * ⛔ An app that leaves the gallery is never unpublished: its last good version
 * stays installable. This command only adds versions.
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { resolveFlowTriggerKind } from '@objectstack/spec/automation';
import { PackageSchema, type PackageMaturity } from '@objectstack/spec/marketplace';

import { APP_LAYOUT, STABLE_VERSION } from './contract.js';
import { parseIndex, type GalleryApp } from './manifest.js';

/** The environment variable the API key is read from, and the only place it is read. */
export const API_KEY_ENV = 'OS_CLOUD_API_KEY';

/** The control plane `os package publish` defaults to (`packages/cli/src/utils/cloud-config.ts`). */
export const DEFAULT_CLOUD_URL = 'https://cloud.objectos.ai';

/** The gallery repository's web address, for the listing's links and images. */
export const DEFAULT_GALLERY_URL = 'https://github.com/objectstack-ai/gallery';

/** The licence the listing declares unless `--license` says otherwise. */
export const DEFAULT_LICENSE = 'Apache-2.0';

/** The one sentence the listing carries when the build declares a scheduled flow. */
export const FREE_PLAN_NOTE = 'Scheduled flows do not run on a Free-plan trial.';
const FREE_PLAN_NOTE_ZH = '免费版试用环境不运行定时流程。';

/** The maturity every gallery listing is published with. */
export const LISTING_MATURITY: PackageMaturity = 'beta';

/** The listing file `os package publish` reads from its working directory. */
const LISTING_FILE = 'objectstack.manifest.json';

/** The whole run is refused: nothing was built or sent. */
export class PublishRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublishRefusal';
  }
}

export interface GalleryPublishOptions {
  /** The gallery checkout: `index.json` and `apps/` at its top. */
  galleryDir: string;
  /** The reverse-domain prefix every package id is made under (`<prefix>.<id>`). */
  idPrefix: string;
  /** The control plane; default `OS_CLOUD_URL`, else {@link DEFAULT_CLOUD_URL}. */
  server?: string;
  /** The listing icon, by URL; `{id}` is replaced with the app id. Preferred over {@link iconFile}. */
  iconUrl?: string;
  /** A local icon file the control plane uploads (it needs an icon store; without one it refuses). */
  iconFile?: string;
  license?: string;
  galleryUrl?: string;
  /** Only these app ids. Every one must be in the index. */
  only?: readonly string[];
  /** Where each app's source is copied, built and published from. */
  workDir: string;
  /** Where the publishing CLI is installed, once per version, and each publish's fresh `HOME`; apart from {@link workDir}. */
  cliDir: string;
  dryRun: boolean;
}

export interface ChildResult {
  exit: number | null;
  /** Everything the child printed, stdout and stderr. */
  output: string;
}

export interface PublishDeps {
  /** The process environment: the API key and the server are read from it; children get an allowlist of it. */
  env: Readonly<Record<string, string | undefined>>;
  /** Run one command to completion. */
  spawn: (cmd: string, args: readonly string[], opts: { cwd: string; env: Record<string, string>; timeoutMs: number }) => Promise<ChildResult>;
  /** `GET` a URL and answer its status and JSON body (`undefined` when it is not JSON). */
  fetchJson: (url: string) => Promise<{ status: number; body: unknown }>;
}

export type AppOutcome =
  | { id: string; kind: 'published'; manifestId: string; version: string; listing?: string; scheduledFlows: number }
  | { id: string; kind: 'skipped'; manifestId: string; version: string; why: string }
  | { id: string; kind: 'failed'; manifestId?: string; version?: string; why: string; tail?: string }
  | { id: string; kind: 'planned'; manifestId: string; version: string; decision: 'publish' | 'skip'; why: string; commands: string[] };

/** The package id an app is published under: the prefix, a dot, the app id with `_` spelled `-`. */
export function manifestIdOf(prefix: string, appId: string): string {
  return `${prefix.replace(/\.+$/, '')}.${appId.replace(/_/g, '-')}`;
}

/** Why `id` is not a package id the control plane accepts, quoting the spec's rule; `undefined` when it is one. */
export function manifestIdProblem(id: string): string | undefined {
  const parsed = PackageSchema.shape.manifestId.safeParse(id);
  return parsed.success ? undefined : parsed.error.issues.map((i) => i.message).join('; ');
}

/** How many scheduled flows (`schedule`, `time_relative`) a built artifact declares, once per flow name. */
export function scheduledFlowCount(artifact: unknown): number {
  const a = (artifact ?? {}) as { flows?: unknown; metadata?: { flows?: unknown } };
  const names = new Set<string>();
  let unnamed = 0;
  for (const flows of [a.flows, a.metadata?.flows]) {
    if (!Array.isArray(flows)) continue;
    for (const flow of flows) {
      const kind = resolveFlowTriggerKind(flow);
      if (kind !== 'schedule' && kind !== 'time_relative') continue;
      const name = (flow as { name?: unknown }).name;
      if (typeof name === 'string' && name !== '') names.add(name);
      else unnamed += 1;
    }
  }
  return names.size + unnamed;
}

/** The listing's short description: the app's one-sentence requirement, and the trial note when it has a scheduled flow. */
export function listingDescription(app: GalleryApp, scheduledFlows: number): string {
  const base = app.summary.en ?? app.title.en;
  return scheduledFlows > 0 ? `${base} ${FREE_PLAN_NOTE}` : base;
}

interface TranscriptView {
  questions: Array<{ id: string; ask: { zh?: string; en?: string } }>;
  halves: Array<{ mode: string; phase: string; turns: Array<{ question: string; persona: string | null; grade: { correct: boolean; cited: boolean; leaks: unknown[] } | null }> }>;
}

function readTranscript(file: string): TranscriptView {
  const t = JSON.parse(readFileSync(file, 'utf8')) as Partial<TranscriptView>;
  if (!Array.isArray(t.questions) || !Array.isArray(t.halves)) throw new Error(`${file} is not a 问数 transcript the exporter wrote`);
  return t as TranscriptView;
}

const HALF_TITLE: Record<string, string> = {
  'scratch/run': 'built from the requirement',
  'scratch/iterate-run': 'after the change request',
  'template/iterate-run': 'installed as a template, then changed',
};

/**
 * The 问数 transcript in a few lines: the counts the index states, then each
 * question of the transcript's last half (the build a customer installs) with
 * how many of its askers passed — correct, cited, and nothing withheld leaked.
 */
export function transcriptSummary(app: GalleryApp, transcript: TranscriptView, transcriptUrl: string): string[] {
  const lines = [
    `${app.qa.questions} data questions, asked as ${app.qa.personas} personas in ${app.qa.turns} turns over the app's MCP door; ${app.operations} write operations graded.`,
  ];
  const last = transcript.halves[transcript.halves.length - 1];
  if (last) {
    lines.push('', `In the last run (${HALF_TITLE[`${last.mode}/${last.phase}`] ?? `${last.mode} · ${last.phase}`}):`, '');
    for (const q of transcript.questions) {
      const turns = last.turns.filter((t) => t.question === q.id);
      if (turns.length === 0) continue;
      const passed = turns.filter((t) => t.grade && t.grade.correct && t.grade.cited && t.grade.leaks.length === 0).length;
      const ask = [q.ask.zh, q.ask.en].filter((s): s is string => typeof s === 'string' && s !== '').join(' / ') || q.id;
      lines.push(`- ${ask} — ${passed} of ${turns.length} asker${turns.length === 1 ? '' : 's'} passed`);
    }
  }
  lines.push('', `Every answer and its grade: [the full transcript](${transcriptUrl}).`);
  return lines;
}

/**
 * The listing README (markdown): the app's title and requirement, the trial
 * note, the screenshots, the 问数 summary, and the app's gallery README with
 * its headings one level down and its relative links pointed at the gallery.
 */
export function listingReadme(app: GalleryApp, appReadme: string, transcript: TranscriptView, scheduledFlows: number | undefined, galleryUrl: string): string {
  const base = galleryUrl.replace(/\/+$/, '');
  const blob = (rel: string) => `${base}/blob/main/${app.path}/${rel}`;
  const raw = (path: string) => `${base}/raw/main/${path}`;
  const lines = [`# ${app.title.en}`, '', app.title.zh, ''];
  if (app.summary.en) lines.push(app.summary.en, '');
  if (app.summary.zh) lines.push(app.summary.zh, '');
  if (scheduledFlows !== undefined && scheduledFlows > 0) {
    lines.push(`> ${FREE_PLAN_NOTE} This app declares ${scheduledFlows} scheduled flow${scheduledFlows === 1 ? ', which stays' : 's, which stay'} idle in an environment on the Free plan.`, `> ${FREE_PLAN_NOTE_ZH}`, '');
  }
  if (app.screenshots.length > 0) {
    lines.push('## Screenshots', '');
    for (const s of app.screenshots) lines.push(`![${s.kind}${s.view ? ` — ${s.view}` : s.object ? ` — ${s.object}` : ''}](${raw(s.path)})`, '');
  }
  lines.push('## 问数 — the data questions it answers', '', ...transcriptSummary(app, transcript, blob(APP_LAYOUT.transcriptMd)), '');
  const body = appReadme
    .split('\n')
    .map((l) => (/^#{1,5} /.test(l) ? `#${l}` : l))
    .join('\n')
    .replace(/\]\(\.\/([^)\s]+)\)/g, (_m, rel: string) => `](${blob(rel)})`);
  lines.push('## The verified build', '', body.trim(), '');
  return `${lines.join('\n')}\n`;
}

export interface PublishPlan {
  manifestId: string;
  version: string;
  /** The listing README file, in the work directory. */
  readmeFile: string;
  description: string;
  homepage: string;
  note: string;
  license: string;
  icon?: { url: string } | { file: string };
}

/** `os package publish`'s arguments for one app (after `run.js package publish`). The key is never among them. */
export function publishArgv(p: PublishPlan): string[] {
  return [
    '--manifest-id', p.manifestId,
    '--version', p.version,
    '--visibility', 'marketplace',
    '--submit',
    '--readme-file', p.readmeFile,
    '--license', p.license,
    ...(p.icon ? ('url' in p.icon ? ['--icon-url', p.icon.url] : ['--icon-file', p.icon.file]) : []),
    '--description', p.description,
    '--homepage-url', p.homepage,
    '--note', p.note,
  ];
}

/** The CLI's script inside a `node_modules` tree: run with `node`, by path, never through `npx`. */
export const CLI_SCRIPT = join('node_modules', '@objectstack', 'cli', 'bin', 'run.js');

/** Install the publishing CLI of `version` into `prefix`: no install script runs, nothing is saved. */
export function cliInstallArgv(prefix: string, version: string): string[] {
  return ['install', '--ignore-scripts', '--no-save', '--no-package-lock', '--no-audit', '--no-fund', '--prefix', prefix, `@objectstack/cli@${version}`];
}

/** The gallery project's install: dev dependencies kept whatever `NODE_ENV` says (the CLI is one). */
export const INSTALL_ARGV = ['npm', ['install', '--include=dev', '--no-audit', '--no-fund']] as const;

/**
 * The environment variables the install and build children may get from the
 * caller's: the search path, the home and temp directories, the locale, CI,
 * the proxy and certificate settings npm needs, and npm's cache, registry and
 * user config. Not `NODE_ENV` (production drops the dev dependencies), not
 * `NODE_OPTIONS`, not any credential.
 */
export const TOOL_ENV: readonly string[] = [
  'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TERM', 'CI',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS',
  'npm_config_cache', 'npm_config_registry', 'npm_config_userconfig', 'NPM_CONFIG_CACHE', 'NPM_CONFIG_REGISTRY', 'NPM_CONFIG_USERCONFIG',
  'SystemRoot', 'ComSpec', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE',
];

/** A command as a shell line, for printing: each argument quoted when it needs to be. */
export function shellLine(cmd: string, args: readonly string[]): string {
  const q = (a: string) => (/^[A-Za-z0-9_./:=@,+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  return [cmd, ...args].map(q).join(' ');
}

const DUPLICATE_VERSION = /Publish version failed \(409\): Version '([^']+)' already exists for package '([^']+)'/;
const ICON_REFUSED = /Icon upload failed \((\d+)\): ([^\n]*)/;

/**
 * What one `os package publish` run answered: published (exit 0, with the
 * listing state it printed), skipped (the control plane's duplicate-version
 * refusal for exactly this version of exactly this package), or failed (an
 * icon upload refused, named as such; anything else).
 */
export function classifyPublish(result: ChildResult, plan: { manifestId: string; version: string }): { kind: 'published'; listing?: string } | { kind: 'skipped'; why: string } | { kind: 'failed'; why: string } {
  if (result.exit === 0) {
    const listing = /Listing:\s*([a-z_]+)/.exec(result.output)?.[1];
    return listing ? { kind: 'published', listing } : { kind: 'published' };
  }
  const dup = DUPLICATE_VERSION.exec(result.output);
  if (dup && dup[1] === plan.version && dup[2] === plan.manifestId) {
    return { kind: 'skipped', why: `the control plane already holds version ${plan.version} of ${plan.manifestId}, in review, approved but unlisted, or rejected (it answered 409 to the version publish; the catalog does not serve it)` };
  }
  const icon = ICON_REFUSED.exec(result.output);
  if (icon) {
    const status = Number(icon[1]);
    const cause = status === 503
      ? 'the control plane has no icon store (a control plane without its registry bucket answers 503)'
      : `the control plane refused it (${status}: ${icon[2]!.trim()})`;
    return { kind: 'failed', why: `the icon upload (--icon-file) was refused: ${cause}. No version was published, but the package row was registered or updated before the upload; pass --icon-url instead` };
  }
  return { kind: 'failed', why: `os package publish exited ${result.exit === null ? 'without a code (killed or not started)' : result.exit}` };
}

/** `text` with every occurrence of the key replaced, so no line this command keeps or prints carries it. */
export function redactKey(text: string, key: string): string {
  return key === '' ? text : text.split(key).join('[redacted]');
}

const tail = (text: string, n = 30) => text.split('\n').slice(-n).join('\n');

/** The environment the CLI install, the install and the build get: the {@link TOOL_ENV} allowlist of the caller's. */
function toolEnv(env: PublishDeps['env']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of TOOL_ENV) {
    const v = env[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** The publish child's whole environment: the search path, a fresh home, the key, the control plane, the org when set. */
function publishEnv(env: PublishDeps['env'], home: string, key: string, server: string): Record<string, string> {
  return { PATH: env.PATH ?? '', HOME: home, [API_KEY_ENV]: key, OS_CLOUD_URL: server, ...(env.OS_ORG_ID ? { OS_ORG_ID: env.OS_ORG_ID } : {}) };
}

/**
 * A fingerprint of every entry under `dir`: each path, its kind and mode, a
 * file's content hash, a link's target. Taken after the CLI install and
 * checked before each keyed publish, so a CLI tree the gallery's code rewrote
 * in between is never run with the key.
 */
export function treeDigest(dir: string): string {
  const h = createHash('sha256');
  const walk = (rel: string) => {
    const names = readdirSync(join(dir, rel)).sort();
    for (const name of names) {
      const r = rel === '' ? name : `${rel}/${name}`;
      const p = join(dir, r);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) h.update(`L ${r} ${readlinkSync(p)}\n`);
      else if (st.isDirectory()) {
        h.update(`D ${r} ${st.mode}\n`);
        walk(r);
      } else if (st.isFile()) h.update(`F ${r} ${st.mode} ${createHash('sha256').update(readFileSync(p)).digest('hex')}\n`);
      else h.update(`O ${r} ${st.mode}\n`);
    }
  };
  walk('');
  return h.digest('hex');
}

/** Whether `p` is `dir` or lies inside it. */
const within = (dir: string, p: string) => {
  const r = relative(resolve(dir), resolve(p));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

/** Copy the app's source into `dst`, nothing it built and no symbolic link. */
function copySource(src: string, dst: string): void {
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, {
    recursive: true,
    filter: (p) => {
      if (lstatSync(p).isSymbolicLink()) throw new Error(`${relative(src, p)} is a symbolic link: only the exported files are published`);
      const rel = relative(src, p).split(/[\\/]/)[0];
      return rel !== 'node_modules' && rel !== 'dist' && rel !== '.objectstack';
    },
  });
}

/**
 * Set {@link LISTING_MATURITY} in the work copy's {@link LISTING_FILE},
 * replacing any `maturity` there and keeping every other key. Written as a new
 * file, so a link the build left in its place is not written through. Throws
 * when the file is missing or is not a JSON object.
 */
function markListingBeta(work: string): void {
  const file = join(work, LISTING_FILE);
  const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('it is not a JSON object');
  rmSync(file);
  writeFileSync(file, `${JSON.stringify({ ...manifest, maturity: LISTING_MATURITY }, null, 2)}\n`, { flag: 'wx' });
}

/** Read the catalog: does it serve `version` of `manifestId`? `undefined` with the reason when it could not be read. */
async function catalogHolds(deps: PublishDeps, server: string, manifestId: string, version: string): Promise<{ holds: boolean } | { unread: string }> {
  try {
    const { status, body } = await deps.fetchJson(`${server}/api/v1/marketplace/packages/${encodeURIComponent(manifestId)}`);
    if (status === 404) return { holds: false };
    if (status !== 200) return { unread: `the catalog answered ${status}` };
    const versions = (body as { data?: { versions?: unknown } } | undefined)?.data?.versions;
    if (!Array.isArray(versions)) return { unread: 'the catalog answer lists no versions' };
    return { holds: versions.some((v) => (v as { version?: unknown })?.version === version) };
  } catch (e) {
    return { unread: `the catalog could not be read: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Publish every app of the gallery that is not published yet; one outcome per app. Throws {@link PublishRefusal} before any call. */
export async function galleryPublish(opts: GalleryPublishOptions, deps: PublishDeps): Promise<AppOutcome[]> {
  // ⛔ First, before any file, network call or child process.
  const key = deps.env[API_KEY_ENV];
  if (key === undefined || key.trim() === '') {
    throw new PublishRefusal(`${API_KEY_ENV} is not set: the ObjectOS Cloud API key of the publishing organization is read from it and from nowhere else. Nothing was built or sent`);
  }
  if (opts.iconUrl !== undefined && opts.iconFile !== undefined) throw new PublishRefusal('pass --icon-url or --icon-file, not both');
  if (within(opts.workDir, opts.cliDir) || within(opts.cliDir, opts.workDir)) {
    throw new PublishRefusal(`the CLI directory ${opts.cliDir} and the work directory ${opts.workDir} must lie apart: the gallery's code runs in the work directory`);
  }
  const indexFile = join(opts.galleryDir, 'index.json');
  if (!existsSync(indexFile)) throw new PublishRefusal(`${indexFile} does not exist: not a gallery checkout`);
  let apps: GalleryApp[];
  try {
    apps = parseIndex(readFileSync(indexFile, 'utf8')).apps;
  } catch (e) {
    throw new PublishRefusal(`${indexFile} is not a gallery index the exporter wrote: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (opts.only) {
    const unknown = opts.only.filter((id) => !apps.some((a) => a.id === id));
    if (unknown.length > 0) throw new PublishRefusal(`--only names ${unknown.map((u) => `\`${u}\``).join(', ')}, which the index does not list`);
    apps = apps.filter((a) => opts.only!.includes(a.id));
  }
  for (const a of apps) {
    const problem = manifestIdProblem(manifestIdOf(opts.idPrefix, a.id));
    if (problem) throw new PublishRefusal(`--id-prefix ${opts.idPrefix} makes \`${manifestIdOf(opts.idPrefix, a.id)}\` for ${a.id}, which is not a package id: ${problem}`);
  }
  const server = (opts.server ?? deps.env.OS_CLOUD_URL ?? DEFAULT_CLOUD_URL).replace(/\/+$/, '');
  const galleryUrl = opts.galleryUrl ?? DEFAULT_GALLERY_URL;
  const license = opts.license ?? DEFAULT_LICENSE;

  // Each app's decision, in index order; the apps to publish carry what their build and publish need.
  interface Pending {
    app: GalleryApp;
    manifestId: string;
    version: string;
    sourceDir: string;
    appReadme: string;
    transcript: TranscriptView;
  }
  const decided = new Map<string, AppOutcome>();
  const pending: Pending[] = [];
  const cliPrefix = (version: string) => join(opts.cliDir, version);
  const homeOf = (id: string) => join(opts.cliDir, 'home', id);
  const planOf = (app: GalleryApp, manifestId: string, version: string, scheduledFlows: number): PublishPlan => ({
    manifestId,
    version,
    readmeFile: join(opts.workDir, `${app.id}.listing.md`),
    description: listingDescription(app, scheduledFlows),
    homepage: `${galleryUrl.replace(/\/+$/, '')}/tree/main/${app.path}`,
    note: `Built and verified on ObjectStack ${version}: scenario run ${app.run} on ${app.runDate}.`,
    license,
    ...(opts.iconUrl !== undefined ? { icon: { url: opts.iconUrl.replace(/\{id\}/g, app.id) } } : opts.iconFile !== undefined ? { icon: { file: opts.iconFile } } : {}),
  });
  const publishLine = (app: GalleryApp, p: PublishPlan) =>
    `env -i PATH="$PATH" HOME=${shellLine(homeOf(app.id), [])} ${API_KEY_ENV}=[redacted] OS_CLOUD_URL=${shellLine(server, [])}${deps.env.OS_ORG_ID ? ` OS_ORG_ID=${shellLine(deps.env.OS_ORG_ID, [])}` : ''} ${shellLine(process.execPath, [join(cliPrefix(p.version), CLI_SCRIPT), 'package', 'publish', ...publishArgv(p)])}`;

  for (const app of apps) {
    const manifestId = manifestIdOf(opts.idPrefix, app.id);
    const version = app.framework.version;
    const appDir = join(opts.galleryDir, app.path);
    const sourceDir = join(appDir, APP_LAYOUT.source);
    const fail = (why: string) => decided.set(app.id, { id: app.id, kind: 'failed', manifestId, version, why });
    if (!STABLE_VERSION.test(version)) {
      fail(`framework.version ${version} is not a stable MAJOR.MINOR.PATCH release`);
      continue;
    }
    if (!existsSync(join(sourceDir, 'objectstack.config.ts'))) {
      fail(`${relative(opts.galleryDir, sourceDir)} holds no objectstack.config.ts`);
      continue;
    }
    let appReadme: string;
    let transcript: TranscriptView;
    try {
      appReadme = readFileSync(join(appDir, APP_LAYOUT.readme), 'utf8');
      transcript = readTranscript(join(appDir, APP_LAYOUT.transcriptJson));
    } catch (e) {
      fail(`the listing cannot be written: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }

    const catalog = await catalogHolds(deps, server, manifestId, version);
    if ('holds' in catalog && catalog.holds) {
      const why = `the marketplace catalog already serves version ${version} of ${manifestId}`;
      decided.set(app.id, opts.dryRun ? { id: app.id, kind: 'planned', manifestId, version, decision: 'skip', why, commands: [] } : { id: app.id, kind: 'skipped', manifestId, version, why });
      continue;
    }

    if (opts.dryRun) {
      const work = join(opts.workDir, app.id);
      decided.set(app.id, {
        id: app.id,
        kind: 'planned',
        manifestId,
        version,
        decision: 'publish',
        why: `${'unread' in catalog ? `${catalog.unread}; ` : 'the catalog does not serve it; '}a version already in review, unlisted or rejected is skipped on the control plane's 409`,
        commands: [
          `${shellLine('npm', cliInstallArgv(cliPrefix(version), version))}   # once per version, before any gallery code runs; the tree is fingerprinted`,
          `cp -R ${shellLine(relative(opts.galleryDir, sourceDir) || '.', [])} ${shellLine(work, [])}   # node_modules, dist and .objectstack left out`,
          `cd ${shellLine(work, [])}`,
          shellLine(INSTALL_ARGV[0], INSTALL_ARGV[1]),
          shellLine(process.execPath, [join(work, CLI_SCRIPT), 'build']),
          `# "maturity": "${LISTING_MATURITY}" is set in ${join(work, LISTING_FILE)} after the build, whatever the source declares: the listing carries the Beta marker`,
          `# the listing README is written to ${planOf(app, manifestId, version, 0).readmeFile} after the build; when the build declares a scheduled flow, --description and the README add: ${FREE_PLAN_NOTE}`,
          `# the CLI tree must still match its fingerprint, else the app fails and nothing runs with the key`,
          publishLine(app, planOf(app, manifestId, version, 0)),
        ],
      });
      continue;
    }
    pending.push({ app, manifestId, version, sourceDir, appReadme, transcript });
  }

  // ⛔ Every publishing CLI is installed before any gallery code runs: no install script, no key, apart from the work directory.
  const clis = new Map<string, { script: string; digest: string } | { failed: string; output?: string }>();
  for (const version of [...new Set(pending.map((p) => p.version))]) {
    const prefix = cliPrefix(version);
    rmSync(prefix, { recursive: true, force: true });
    mkdirSync(prefix, { recursive: true });
    const res = await deps.spawn('npm', cliInstallArgv(prefix, version), { cwd: prefix, env: toolEnv(deps.env), timeoutMs: 10 * 60_000 });
    const script = join(prefix, CLI_SCRIPT);
    if (res.exit !== 0) clis.set(version, { failed: `installing @objectstack/cli@${version} exited ${res.exit}`, output: res.output });
    else if (!existsSync(script)) clis.set(version, { failed: `installing @objectstack/cli@${version} wrote no ${CLI_SCRIPT}`, output: res.output });
    else clis.set(version, { script, digest: treeDigest(prefix) });
  }

  for (const { app, manifestId, version, sourceDir, appReadme, transcript } of pending) {
    const failed = (why: string, out?: string): void => {
      decided.set(app.id, { id: app.id, kind: 'failed', manifestId, version, why, ...(out !== undefined ? { tail: tail(redactKey(out, key)) } : {}) });
    };
    const publisher = clis.get(version)!;
    if ('failed' in publisher) {
      failed(publisher.failed, publisher.output);
      continue;
    }
    const work = join(opts.workDir, app.id);
    try {
      copySource(sourceDir, work);
    } catch (e) {
      failed(`the source cannot be copied: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const install = await deps.spawn(INSTALL_ARGV[0], INSTALL_ARGV[1], { cwd: work, env: toolEnv(deps.env), timeoutMs: 15 * 60_000 });
    if (install.exit !== 0) {
      failed(`npm install exited ${install.exit}`, install.output);
      continue;
    }
    const localCli = join(work, CLI_SCRIPT);
    if (!existsSync(localCli)) {
      failed(`npm install left no @objectstack/cli in node_modules (${CLI_SCRIPT}): the project must declare it; the build is never fetched through npx`, install.output);
      continue;
    }
    const build = await deps.spawn(process.execPath, [localCli, 'build'], { cwd: work, env: toolEnv(deps.env), timeoutMs: 10 * 60_000 });
    const artifactFile = join(work, 'dist', 'objectstack.json');
    if (build.exit !== 0 || !existsSync(artifactFile)) {
      failed(build.exit !== 0 ? `objectstack build exited ${build.exit}` : 'objectstack build wrote no dist/objectstack.json', build.output);
      continue;
    }
    let scheduledFlows: number;
    try {
      scheduledFlows = scheduledFlowCount(JSON.parse(readFileSync(artifactFile, 'utf8')));
    } catch (e) {
      failed(`dist/objectstack.json is not JSON: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    try {
      markListingBeta(work);
    } catch (e) {
      failed(`${LISTING_FILE} cannot be given the Beta marker, so nothing was run with the key: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const p = planOf(app, manifestId, version, scheduledFlows);
    rmSync(p.readmeFile, { force: true });
    writeFileSync(p.readmeFile, listingReadme(app, appReadme, transcript, scheduledFlows, galleryUrl), { flag: 'wx' });
    // ⛔ The key is only ever passed to the CLI this command installed, unchanged since (code that escapes its process group can still read it).
    let digest: string;
    try {
      digest = treeDigest(cliPrefix(version));
    } catch (e) {
      digest = `unreadable: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (digest !== publisher.digest) {
      failed(`the publishing CLI under ${cliPrefix(version)} changed after it was installed (code the install or build ran reached it): nothing was run with the key`);
      continue;
    }
    const home = homeOf(app.id);
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home, { recursive: true });
    const res = await deps.spawn(process.execPath, [publisher.script, 'package', 'publish', ...publishArgv(p)], { cwd: work, env: publishEnv(deps.env, home, key, server), timeoutMs: 10 * 60_000 });
    const verdict = classifyPublish(res, { manifestId, version });
    if (verdict.kind === 'published') decided.set(app.id, { id: app.id, kind: 'published', manifestId, version, scheduledFlows, ...(verdict.listing ? { listing: verdict.listing } : {}) });
    else if (verdict.kind === 'skipped') decided.set(app.id, { id: app.id, kind: 'skipped', manifestId, version, why: verdict.why });
    else failed(verdict.why, res.output);
  }
  return apps.map((a) => decided.get(a.id)!);
}

/** The lines the CLI prints for the outcomes, one block per app, then a count. */
export function renderOutcomes(outcomes: readonly AppOutcome[]): string[] {
  const lines: string[] = [];
  for (const o of outcomes) {
    switch (o.kind) {
      case 'published':
        lines.push(`published: ${o.id} as ${o.manifestId}@${o.version}${o.listing ? ` · listing ${o.listing}` : ''}${o.scheduledFlows > 0 ? ` · ${o.scheduledFlows} scheduled flow(s): the listing says they do not run on a Free-plan trial` : ''}`);
        break;
      case 'skipped':
        lines.push(`skipped: ${o.id} as ${o.manifestId}@${o.version} — ${o.why}`);
        break;
      case 'failed':
        lines.push(`failed: ${o.id}${o.manifestId ? ` as ${o.manifestId}@${o.version}` : ''} — ${o.why}`);
        if (o.tail) lines.push(...o.tail.split('\n').map((l) => `    ${l}`));
        break;
      case 'planned':
        lines.push(`would ${o.decision}: ${o.id} as ${o.manifestId}@${o.version} — ${o.why}`);
        lines.push(...o.commands.map((c) => `    ${c}`));
        break;
    }
  }
  const count = (k: AppOutcome['kind']) => outcomes.filter((o) => o.kind === k).length;
  lines.push(
    outcomes.some((o) => o.kind === 'planned')
      ? `gallery-publish --dry-run: ${outcomes.filter((o) => o.kind === 'planned' && o.decision === 'publish').length} to publish, ${outcomes.filter((o) => o.kind === 'planned' && o.decision === 'skip').length} to skip; nothing was built or published`
      : `gallery-publish: ${count('published')} published, ${count('skipped')} skipped, ${count('failed')} failed`,
  );
  return lines;
}
