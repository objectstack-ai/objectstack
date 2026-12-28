#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// render-product-demo: record a product film from the really running product.
//
//   node docs/screenshots/product-demo/render-product-demo.mjs --hotcrm ../hotcrm --out <dir>
//   node docs/screenshots/product-demo/render-product-demo.mjs --film platform --out <dir>
//   node docs/screenshots/product-demo/render-product-demo.mjs --film hoterp --hoterp ../hoterp --out <dir>
//   node docs/screenshots/product-demo/render-product-demo.mjs --film shorts --voice <dir> --out <dir>
//   node docs/screenshots/product-demo/render-product-demo.mjs --film course --app <blank project> --voice <dir> --out <dir>
//   node docs/screenshots/product-demo/render-product-demo.mjs --film course-later --app <project> --db <sqlite file> --voice <dir> --out <dir>
//
// One run, from nothing to <dir>/<film>-overview-en.mp4 (3840 x 2160, 60 frames a second): it boots the
// app on a new database, photographs every screen of the story, speaks the narration offline, and
// composes picture, score and voice. `hotcrm` (the default) films HotCRM; `platform` films ObjectStack
// itself through the showcase app of this repository; `hoterp` films HotERP; `shorts` and `shorts-en` film
// eight short films on HotCRM, in Chinese and in English, from one boot, with the spoken lines read from
// `--voice`; `course` and `course-en` film the lessons of a course that builds an app in Studio, in the same
// two languages, starting from a blank project; `course-later` and `course-later-en` film the lessons after
// those, on a copy of the database they left. `--only <id>` composes one of a set. README.md has the
// prerequisites, the licences of what is downloaded, and the exit codes.
//
// ## Honesty rules this script enforces rather than trusts
//
//   - Every pixel of product UI is a screenshot of the app this run booted (capture.mjs,
//     capture-platform.mjs, capture-hoterp.mjs). A text, button or region the story needs and the screen does not have stops
//     the run and is named; nothing is drawn in its place.
//   - An approval in a film is a real one: the run clicks Approve and Confirm, and films the record that
//     the server then shows. So are the MCP calls, the one that is carried out and the one that is refused.
//   - Code, terminal and request cards (cards.mjs) show the file, this run's output and the bytes sent.
//   - Claims a screen cannot show (`sourceFacts` and `chips` in a storyboard) are checked against the source.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureCourse } from './capture-course.mjs';
import { captureLater } from './capture-course-later.mjs';
import { capturePlatform } from './capture-platform.mjs';
import { captureHoterp } from './capture-hoterp.mjs';
import { captureShorts } from './capture-shorts.mjs';
import { captureStory } from './capture.mjs';
import { claudeCodeReady, openClaudeCode } from './claude-code.mjs';
import { Refusal } from './refusal.mjs';
import { buildTimeline } from './timeline.mjs';
import { drawTitles } from './titles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const SIZE = { width: 3840, height: 2160, fps: 60 };

// Downloaded at run time, never committed. `sha512` is the registry's integrity value of the tarball.
const PACKAGES = {
  model: { spec: 'kokoro-q8-shards@1.0.0', sha512: 'KoJQ203LxUOFrHAm12mu+hRmvqTmOcCgz61OVgTxmxX4isWaufLCF6kYz+QwOzVFYGNS62HHJWBHUbhzeoR43g==' },
  voices: { spec: '@beatsheet/voice-kokoro@0.3.0', sha512: 'UaK7CEA9ENtR267szuRAiIfytT8VVlW0KMiCgrspc1oq5dP9a0l+W7Mf8W+0dZr0jqtt7J9RLX5sjd4OIA0jTA==' },
  font: { spec: '@fontsource-variable/inter@5.3.2', sha512: 'uCZvVMkXSHx/ZIfx4ahVFFH1iyI+Lm2utPI5X12NXXfoAjWBm50tC6N9clm5vBrAl0Fm0sa5Vrnr1qYGcEs67A==' },
  cjk: { spec: '@fontsource-variable/noto-sans-sc@5.3.2', sha512: 'mb8U97YKhpQdxfVJMRQr0jVWtP5yXObNSHzKTQ4NzwOd/A20pi0cOl1UFX1ZffqQ+HkBu/WplAZtMN/yjh4P8A==' },
  mono: { spec: '@fontsource/ibm-plex-mono@5.3.2', sha512: 'FTiS2Eikv25AeMo5qslJhEAV4VWzREQE37VzgXCd3ekccNCGaegEhJdj+rPTvAIxNbshImF1GzOcLFQR9d6T/w==' },
};

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const log = (line) => console.log(line);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stripAnsi = (s) => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');

const children = new Set();

/** Run a program to its end and give back its output. Asynchronous, so a signal can stop it. */
function run(cmd, argv, { code = 6, what = cmd, ...options } = {}) {
  return new Promise((ok, fail) => {
    const child = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    children.add(child);
    let stdout = '';
    let all = '';
    child.stdout.on('data', (d) => { stdout += d; all += d; });
    child.stderr.on('data', (d) => { all += d; });
    const stop = (why) => fail(new Refusal(code, `${what} failed (${why}): ${all.trim().split('\n').slice(-15).join('\n')}`));
    child.on('error', (e) => { children.delete(child); stop(e.message); });
    child.on('close', (status, signal) => {
      children.delete(child);
      if (status === 0) ok(stdout);
      else stop(signal ?? `exit ${status}`);
    });
  });
}

// ── what the run needs ───────────────────────────────────────────────────────

async function preflight(film, storyboard) {
  const out = opt('--out');
  if (!out) throw new Refusal(2, 'say where the film goes: --out <dir>');
  const root = film.checkout();
  const holds = (says, file, text) => {
    if (!existsSync(join(root, file)) || !readFileSync(join(root, file), 'utf8').includes(text)) throw new Refusal(5, `the film says "${says}", but ${file} no longer contains \`${text}\``);
  };
  for (const { says, file, text } of storyboard.sourceFacts) for (const t of text) holds(says, file, t);
  for (const { chips = [] } of film.stories(storyboard).flatMap((s) => s.scenes)) for (const { file, key } of chips) holds(`${file} ${key}`, join(storyboard.sources, file), key);
  const executablePath = join(process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers', 'chromium');
  if (!existsSync(executablePath)) throw new Refusal(2, `no preinstalled Chromium at ${executablePath}: set PLAYWRIGHT_BROWSERS_PATH; this script never runs playwright install`);
  for (const tool of ['ffmpeg', 'ffprobe', 'python3', 'npm', 'tar']) {
    if (spawnSync(tool, [tool.startsWith('ff') ? '-version' : '--version']).status !== 0) throw new Refusal(2, `no ${tool} on PATH`);
  }
  const version = (await run('python3', ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { code: 2 })).trim();
  if (!['3.12', '3.13'].includes(version)) throw new Refusal(2, `python3 is ${version}; the speech packages need 3.12 or 3.13`);
  film.preflight?.(storyboard);
  mkdirSync(out, { recursive: true });
  return { out: resolve(out), root, executablePath };
}

const cache = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'objectstack-product-demo');

/** Fetch one pinned npm tarball, check it, and unpack it into a directory of its own. */
async function fetchPackage({ spec, sha512 }) {
  const dir = join(cache, `${spec.replace(/[^\w.-]+/g, '_')}-${createHash('sha256').update(sha512).digest('hex').slice(0, 8)}`);
  if (existsSync(dir)) return join(dir, 'package');
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, 'fetch-'));
  try {
    log(`  fetching ${spec}`);
    const [{ filename }] = JSON.parse(await run('npm', ['pack', spec, '--json', '--ignore-scripts'], { cwd: temp, code: 3, what: `npm pack ${spec}` }));
    const tarball = join(temp, basename(filename));
    const got = createHash('sha512').update(readFileSync(tarball)).digest('base64');
    if (got !== sha512) throw new Refusal(3, `${spec} is not the pinned tarball (sha512 ${got})`);
    await run('tar', ['-xzf', tarball, '-C', temp], { code: 3 });
    rmSync(tarball);
    renameSync(temp, dir);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return join(dir, 'package');
}

async function pythonEnv() {
  const requirements = join(HERE, 'requirements.txt');
  const dir = join(cache, `python-${createHash('sha256').update(readFileSync(requirements)).digest('hex').slice(0, 12)}`);
  const python = join(dir, 'bin', 'python');
  if (!existsSync(join(dir, 'ready'))) {
    log('  installing the Python packages');
    await run('python3', ['-m', 'venv', '--clear', dir], { code: 3, what: 'python3 -m venv' });
    await run(python, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--only-binary', ':all:', '-r', requirements], { code: 3, what: 'pip install' });
    writeFileSync(join(dir, 'ready'), '');
  }
  return python;
}

// ── the running app ──────────────────────────────────────────────────────────

let work;
let server;
let serverLog = '';
let serverExited = false;

function killServer(signal) {
  if (!server || serverExited) return;
  try { process.kill(-server.pid, signal); } catch { /* group already gone */ }
}

async function stopServer() {
  killServer('SIGTERM');
  for (let i = 0; server && i < 60 && !serverExited; i++) await sleep(250);
  killServer('SIGKILL');
}

process.on('exit', () => {
  for (const child of children) child.kill('SIGTERM');
  killServer('SIGKILL');
  if (work && !args.includes('--keep')) rmSync(work, { recursive: true, force: true });
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

/** A free port: the one the docs use when nothing else has it, because a film may show it. */
function freePort(preferred = 3000) {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', (e) => (preferred && e.code === 'EADDRINUSE' ? freePort(0).then(ok, fail) : fail(e)));
    s.listen(preferred, () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

const bootLog = () => stripAnsi(readFileSync(serverLog, 'utf8'));

/** Start the app's server and wait until it answers, and has printed `printed` where that is asked for. */
async function startServer({ what, cmd, argv, cwd, base, env = {}, printed }) {
  serverLog = join(work, 'server.log');
  serverExited = false;
  const output = openSync(serverLog, 'w');
  server = spawn(cmd, argv, {
    cwd,
    detached: true, // its own process group, so teardown reaches the serve child too
    stdio: ['ignore', output, output], // a file, not a pipe, so a busy parent cannot stall the server
    env: { ...process.env, ...env, FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  const started = server;
  server.on('exit', () => { if (server === started) serverExited = true; });
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline && !serverExited) {
    const res = await fetch(`${base}/api/v1/ready`).catch(() => undefined);
    if (res?.ok && (!printed || bootLog().includes(printed))) return;
    await sleep(500);
  }
  throw new Refusal(4, `${what} did not come up at ${base}:\n${bootLog().split('\n').slice(-25).join('\n')}`);
}

/** A copy of an app's checkout in the work directory, on the checkout's own dependencies. */
function copyOf(checkout) {
  const app = join(work, 'app');
  const skip = new Set(['node_modules', '.git', '.objectstack', 'dist'].map((n) => join(checkout, n)));
  cpSync(checkout, app, { recursive: true, filter: (p) => !skip.has(p) });
  symlinkSync(join(checkout, 'node_modules'), join(app, 'node_modules'));
  return app;
}

/** Boot a copy of HotCRM, so neither its local state nor this run's touches the other. */
async function bootHotcrm(hotcrm, locale) {
  const app = copyOf(hotcrm);
  if (locale) {
    // The seed follows the app's default locale, and only the copy is changed.
    const file = join(app, 'src', 'sales', 'index.ts');
    const source = readFileSync(file, 'utf8');
    const localised = source.replace(/defaultLocale: '[^']+'/, `defaultLocale: '${locale}'`);
    if (localised === source) throw new Refusal(5, `${file} no longer sets a defaultLocale to replace with ${locale}`);
    writeFileSync(file, localised);
  }
  const port = await freePort();
  const base = `http://localhost:${port}`;
  await startServer({
    what: 'HotCRM', cwd: app, base, cmd: join(app, 'node_modules', '.bin', 'objectstack'),
    argv: ['dev', '-p', String(port), '--no-watch', '-d', `file:${join(work, 'demo.sqlite')}`],
    env: { NODE_ENV: 'development', OS_HOME: join(work, 'home') },
  });
  log(`  HotCRM is up on :${port}, on a new database; staffing the demo organisation`);
  await run(join(app, 'node_modules', '.bin', 'tsx'), ['scripts/demo-staff.ts', '--url', base, '--seed-wait', '400'], { cwd: app, code: 4, what: 'demo-staff', timeout: 600_000 });
  return base;
}

/**
 * Boot a copy of HotERP twice on one new database: first to load the demo company, then with its jobs
 * running, because the film needs the plan calculated. With the jobs on, the first start finds the
 * database locked while it loads.
 */
async function bootHoterp(hoterp) {
  const app = copyOf(hoterp);
  // The types of its objects are not committed, and the build checks its code against them.
  await run(join(app, 'node_modules', '.bin', 'objectstack'), ['generate', 'types'], { cwd: app, code: 4, what: 'objectstack generate types' });
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const start = {
    what: 'HotERP', cwd: app, base, cmd: join(app, 'node_modules', '.bin', 'objectstack'),
    argv: ['dev', '-p', String(port), '--no-watch', '-d', `file:${join(work, 'demo.sqlite')}`],
  };
  const env = { NODE_ENV: 'development', OS_HOME: join(work, 'home') };
  await startServer({ ...start, env, printed: 'settled' });
  await stopServer();
  await startServer({ ...start, env: { ...env, OS_AUTOMATION_SCHEDULED_WORK_ENABLED: 'true' }, printed: 'Press Ctrl+C to stop' });
  log(`  HotERP is up on :${port}, on a new database with its demo company`);
  return base;
}

/** The checkout of an app that has a repository of its own, next to this one unless `--<name>` says where. */
function checkoutOf(name, title) {
  const root = resolve(opt(`--${name}`) ?? join(REPO, '..', name));
  if (!existsSync(join(root, 'objectstack.manifest.json'))) throw new Refusal(2, `no ${title} checkout at ${root}: pass --${name} <dir>`);
  if (!existsSync(join(root, 'node_modules', '.bin', 'objectstack'))) throw new Refusal(2, `${root} has no installed dependencies: run pnpm install there`);
  return root;
}

// ── the films ────────────────────────────────────────────────────────────────

const hotcrmCheckout = () => checkoutOf('hotcrm', 'HotCRM');

/** A set of films from one set of screens: they share the music, the colours and a recorded voice. */
const RECORDED = {
  stories({ prefix, films, bpm, theme, music }) {
    return Object.entries(films)
      .filter(([id]) => !opt('--only') || id === opt('--only'))
      .map(([id, film]) => ({ id, bpm, theme, music, ...film, file: `${prefix}-${id}-${this.lang}` }));
  },
  voice: (story, line) => join(resolve(opt('--voice')), `${story.id}-${line}.wav`),
  preflight(storyboard) {
    if (!opt('--voice')) throw new Refusal(2, 'these films take their voice from recordings: --voice <dir>, with <film>-<line>.wav in it');
    for (const story of this.stories(storyboard)) for (const i of story.scenes.keys()) if (!existsSync(this.voice(story, i))) throw new Refusal(2, `no recording at ${this.voice(story, i)}`);
    if (this.lang !== 'zh') return;
    // The screens are drawn with this machine's fonts, unlike the titles.
    const font = spawnSync('fc-match', [':lang=zh-cn', 'family'], { encoding: 'utf8' }).stdout ?? '';
    if (!/Noto Sans CJK|Source Han Sans/.test(font)) throw new Refusal(2, `Chinese text would be drawn in "${font.trim()}": install Noto Sans CJK (fonts-noto-cjk)`);
  },
};

/** A course builds its app by hand, so it runs on a project that `create-objectstack` made. */
const COURSE = {
  icon: null,
  playwright: join(REPO, 'package.json'),
  checkout() {
    const root = resolve(opt('--app') ?? '.');
    if (!existsSync(join(root, 'node_modules', '.bin', 'objectstack'))) throw new Refusal(2, `${root} is no installed ObjectStack project: make one with "npx create-objectstack blank --template blank --locale ${this.lang === 'zh' ? 'zh-Hans' : this.lang}" and pass it with --app`);
    return root;
  },
  ...RECORDED,
};

/** Boot the project of a course on a new database, or on a copy of the one at `from`. */
async function bootProject(root, from) {
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const db = join(work, 'course.sqlite');
  if (from) cpSync(from, db);
  await startServer({
    what: 'the project', cwd: root, base, cmd: join(root, 'node_modules', '.bin', 'objectstack'),
    argv: ['dev', '-p', String(port), '--no-watch', '-d', `file:${db}`],
    env: { NODE_ENV: 'development', OS_HOME: join(work, 'home') },
  });
  log(`  the project is up on :${port}, on ${from ? 'a copy of the database' : 'a new database'}`);
  return base;
}

/** The short HotCRM films, one storyboard for each language they are recorded in. */
const shorts = (lang, storyboard) => ({
  lang,
  storyboard,
  icon: null, // the ObjectOS mark, beside this script
  playwright: 'package.json',
  checkout: hotcrmCheckout,
  ...RECORDED,
  async record({ root, storyboard, ...run }) {
    const base = await bootHotcrm(root, lang === 'en' ? undefined : storyboard.languages[lang].browserLocale);
    return captureShorts({ ...run, base, storyboard });
  },
});

/**
 * What differs from film to film: where the app comes from, and how it is booted and walked through.
 * `icon` and `playwright` (the package whose @playwright/test drives the browser) are inside the checkout.
 */
const FILMS = {
  hotcrm: {
    lang: 'en',
    storyboard: 'storyboard.json',
    icon: 'assets/icon.svg',
    playwright: 'package.json',
    checkout: hotcrmCheckout,
    stories: (storyboard) => [{ ...storyboard, file: 'hotcrm-overview-en', seconds: { min: 55, max: 80 } }],
    async record({ root, storyboard, ...run }) {
      const base = await bootHotcrm(root);
      return captureStory({ ...run, base, app: storyboard.app, persona: storyboard.persona });
    },
  },
  hoterp: {
    lang: 'en',
    storyboard: 'hoterp.json',
    stories: (storyboard) => [{ ...storyboard, file: 'hoterp-overview-en', seconds: { min: 70, max: 100 } }],
    icon: 'assets/icon.svg',
    playwright: 'package.json',
    checkout: () => checkoutOf('hoterp', 'HotERP'),
    async record({ root, storyboard, ...run }) {
      return captureHoterp({ ...run, base: await bootHoterp(root), storyboard });
    },
  },
  platform: {
    lang: 'en',
    storyboard: 'platform.json',
    stories: (storyboard) => [{ ...storyboard, file: 'platform-overview-en', seconds: { min: 70, max: 100 } }],
    icon: 'apps/docs/public/logo.svg',
    playwright: 'examples/app-showcase/package.json',
    checkout() {
      if (!existsSync(join(REPO, 'packages', 'cli', 'dist'))) throw new Refusal(2, 'the workspace is not built: run pnpm install, pnpm build and pnpm console:build');
      return REPO;
    },
    async record({ root, storyboard, ...run }) {
      const port = await freePort();
      const base = `http://localhost:${port}`;
      const argv = ['dev:showcase', '--', '--fresh', '-p', String(port)];
      await startServer({ what: 'the showcase', cwd: root, base, cmd: 'pnpm', argv, printed: 'Press Ctrl+C to stop' });
      log(`  the showcase is up on :${port}, on a new database`);
      return capturePlatform({ ...run, base, repo: root, storyboard, bootLog: bootLog(), command: `pnpm ${argv.join(' ')}` });
    },
  },
  shorts: shorts('zh', 'shorts.json'),
  'shorts-en': shorts('en', 'shorts-en.json'),
  course: {
    lang: 'zh',
    storyboard: 'course.json',
    ...COURSE,
    async record({ root, storyboard, ...run }) {
      const base = await bootProject(root);
      return captureCourse({ ...run, base, storyboard });
    },
  },
  'course-later': {
    lang: 'zh',
    storyboard: 'course-later.json',
    ...COURSE,
    preflight(storyboard) {
      if (!opt('--db') || !existsSync(opt('--db'))) throw new Refusal(2, 'these lessons go on from the ones before: --db <sqlite file>, the database that lesson 4 left');
      claudeCodeReady();
      RECORDED.preflight.call(this, storyboard);
    },
    async record({ root, storyboard, ...run }) {
      const base = await bootProject(root, resolve(opt('--db')));
      return captureLater({ ...run, base, storyboard, claude: openClaudeCode(work) });
    },
  },
};

// The same lessons in English: the walks read their words from the storyboard.
FILMS['course-en'] = { ...FILMS.course, lang: 'en', storyboard: 'course.en.json' };
FILMS['course-later-en'] = { ...FILMS['course-later'], lang: 'en', storyboard: 'course-later.en.json' };

// ── the film ─────────────────────────────────────────────────────────────────

const duration = async (file) => Number(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]));

async function checkFilm(file, total, allowed) {
  const { streams, format } = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const seconds = Number(format.duration);
  if (!audio) throw new Refusal(6, 'the film has no sound');
  if (video?.width !== SIZE.width || video?.height !== SIZE.height) throw new Refusal(6, `the film measures ${video?.width} x ${video?.height}, expected ${SIZE.width} x ${SIZE.height}`);
  if (seconds < allowed.min || seconds > allowed.max || Math.abs(seconds - total) > 0.5) throw new Refusal(6, `the film runs ${seconds.toFixed(1)} s; the story is ${total.toFixed(1)} s, and ${allowed.min}-${allowed.max} s is allowed`);
  log(`film  ${file}  ${video.width} x ${video.height}  ${seconds.toFixed(1)} s  ${(Number(format.size) / 1e6).toFixed(1)} MB`);
}

async function main() {
  const name = opt('--film') ?? 'hotcrm';
  const film = Object.hasOwn(FILMS, name) ? FILMS[name] : undefined;
  if (!film) throw new Refusal(2, `there is no film "${name}": --film takes ${Object.keys(FILMS).join(' or ')}`);
  const { lang } = film;
  const storyboard = JSON.parse(readFileSync(join(HERE, film.storyboard), 'utf8'));
  const { out, root, executablePath } = await preflight(film, storyboard);
  log('→ tools');
  const spoken = !film.voice; // the narration is synthesised here, not handed in
  const [inter, plex, cjk, model, voices] = await Promise.all([
    PACKAGES.font, PACKAGES.mono, lang === 'zh' && PACKAGES.cjk, spoken && PACKAGES.model, spoken && PACKAGES.voices,
  ].map((p) => p && fetchPackage(p)));
  const fonts = { sans: join(inter, 'files', 'inter-latin-opsz-normal.woff2'), mono: join(plex, 'files', 'ibm-plex-mono-latin-400-normal.woff2') };
  const python = await pythonEnv();

  const { chromium } = createRequire(join(root, film.playwright))('@playwright/test');
  work = mkdtempSync(join(tmpdir(), 'product-demo-'));
  let browser;
  try {
    browser = await chromium.launch({ executablePath, args: ['--font-render-hinting=none', '--disable-gpu'] });

    log(`→ screens (${name})`);
    const shots = await film.record({ root, storyboard, browser, fonts, text: { id: lang, ...storyboard.languages[lang] }, dir: work, log });
    await stopServer();

    for (const story of film.stories(storyboard)) {
      const dir = join(work, story.file);
      mkdirSync(dir);
      log(`→ narration and titles (${story.file})`);
      let files;
      if (spoken) {
        const lines = join(dir, 'lines.json');
        writeFileSync(lines, JSON.stringify(story.scenes.map((s) => s.text[lang].say)));
        await run(python, ['-I', join(HERE, 'narrate.py'), lines, join(dir, 'voice'), '--shards', model, '--voices', join(voices, 'voices')], { what: 'narrate.py' });
        files = story.scenes.map((_, i) => join(dir, 'voice', `line-${i}.wav`));
      } else {
        files = story.scenes.map((_, i) => film.voice(story, i));
      }
      const takes = await Promise.all(files.map(async (file) => ({ file, seconds: await duration(file) })));
      await drawTitles({
        browser, scenes: story.scenes, lang, dir, font: fonts.sans, mono: fonts.mono, cjk: cjk && join(cjk, 'index.css'),
        icon: film.icon ? join(root, film.icon) : join(HERE, 'objectos.svg'), gradient: story.theme?.text,
      });

      log(`→ film (${story.file})`);
      const timeline = buildTimeline({ storyboard: story, lang, shots, voices: takes });
      const timelineFile = join(dir, 'timeline.json');
      writeFileSync(timelineFile, JSON.stringify(timeline));
      const mix = join(dir, 'mix.wav');
      await run(python, ['-I', join(HERE, 'soundtrack.py'), timelineFile, mix], { what: 'soundtrack.py' });
      const mastered = join(dir, 'mastered.wav');
      await run('ffmpeg', ['-v', 'error', '-y', '-i', mix, '-af', 'loudnorm=I=-15:TP=-1.5:LRA=9', '-ar', '48000', mastered]);
      const picture = join(dir, 'film.mp4');
      await run(python, ['-I', join(HERE, 'compose.py'), timelineFile, picture, '--audio', mastered, '--size', String(SIZE.width), '--fps', String(SIZE.fps)], { what: 'compose.py' });
      const target = join(out, `${story.file}.mp4`);
      cpSync(picture, target);
      await checkFilm(target, timeline.total, story.seconds);
    }
  } finally {
    await stopServer();
    await browser?.close();
    if (args.includes('--keep')) log(`work files kept in ${work}`);
  }
}

main().catch(async (err) => {
  await stopServer();
  console.error(`✗ ${err.message}`);
  process.exit(err instanceof Refusal ? err.code : 1);
});
