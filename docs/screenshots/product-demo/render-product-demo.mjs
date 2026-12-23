#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// render-product-demo: record the HotCRM product overview film from a really running HotCRM.
//
//   node docs/screenshots/product-demo/render-product-demo.mjs --hotcrm ../hotcrm --out <dir>
//
// One run, from nothing to <dir>/hotcrm-overview-en.mp4 (3840 x 2160, 60 frames a second, about 70 s):
// it boots HotCRM on a new database, staffs the demo organisation, photographs every screen of the
// story, speaks the narration offline, and composes picture, score and voice. README.md has the
// prerequisites, the licences of what is downloaded, and the exit codes.
//
// ## Honesty rules this script enforces rather than trusts
//
//   - Every pixel of product UI is a screenshot of the HotCRM this run booted (capture.mjs). A text,
//     button or region the story needs and the screen does not have stops the run and is named;
//     nothing is drawn in its place.
//   - The approval in the film is a real one: the run clicks Approve and Confirm, and films the record
//     that the server then shows.
//   - Claims a screen cannot show (`sourceFacts` in storyboard.json) are checked against HotCRM's source.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureStory } from './capture.mjs';
import { Refusal } from './refusal.mjs';
import { buildTimeline } from './timeline.mjs';
import { drawTitles } from './titles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const LANG = 'en';
const SIZE = { width: 3840, height: 2160, fps: 60 };
const SECONDS = { min: 55, max: 80 };

// Downloaded at run time, never committed. `sha512` is the registry's integrity value of the tarball.
const PACKAGES = {
  model: { spec: 'kokoro-q8-shards@1.0.0', sha512: 'KoJQ203LxUOFrHAm12mu+hRmvqTmOcCgz61OVgTxmxX4isWaufLCF6kYz+QwOzVFYGNS62HHJWBHUbhzeoR43g==' },
  voices: { spec: '@beatsheet/voice-kokoro@0.3.0', sha512: 'UaK7CEA9ENtR267szuRAiIfytT8VVlW0KMiCgrspc1oq5dP9a0l+W7Mf8W+0dZr0jqtt7J9RLX5sjd4OIA0jTA==' },
  font: { spec: '@fontsource-variable/inter@5.3.2', sha512: 'uCZvVMkXSHx/ZIfx4ahVFFH1iyI+Lm2utPI5X12NXXfoAjWBm50tC6N9clm5vBrAl0Fm0sa5Vrnr1qYGcEs67A==' },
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

async function preflight(storyboard) {
  const out = opt('--out');
  if (!out) throw new Refusal(2, 'say where the film goes: --out <dir>');
  const hotcrm = resolve(opt('--hotcrm') ?? join(REPO, '..', 'hotcrm'));
  if (!existsSync(join(hotcrm, 'objectstack.manifest.json'))) throw new Refusal(2, `no HotCRM checkout at ${hotcrm}: pass --hotcrm <dir>`);
  if (!existsSync(join(hotcrm, 'node_modules', '.bin', 'objectstack'))) throw new Refusal(2, `${hotcrm} has no installed dependencies: run pnpm install there`);
  for (const { says, file, text } of storyboard.sourceFacts) {
    const source = readFileSync(join(hotcrm, file), 'utf8');
    for (const t of text) if (!source.includes(t)) throw new Refusal(5, `the film says "${says}", but ${file} no longer contains \`${t}\``);
  }
  const executablePath = join(process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers', 'chromium');
  if (!existsSync(executablePath)) throw new Refusal(2, `no preinstalled Chromium at ${executablePath}: set PLAYWRIGHT_BROWSERS_PATH; this script never runs playwright install`);
  for (const tool of ['ffmpeg', 'ffprobe', 'python3', 'npm', 'tar']) {
    if (spawnSync(tool, [tool.startsWith('ff') ? '-version' : '--version']).status !== 0) throw new Refusal(2, `no ${tool} on PATH`);
  }
  const version = (await run('python3', ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { code: 2 })).trim();
  if (!['3.12', '3.13'].includes(version)) throw new Refusal(2, `python3 is ${version}; the speech packages need 3.12 or 3.13`);
  mkdirSync(out, { recursive: true });
  return { out: resolve(out), hotcrm, executablePath };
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

// ── HotCRM ───────────────────────────────────────────────────────────────────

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

function freePort() {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

/** Boot a copy of the app, so neither its local state nor this run's touches the other. */
async function bootHotcrm(hotcrm) {
  const app = join(work, 'app');
  const skip = new Set(['node_modules', '.git', '.objectstack', 'dist'].map((n) => join(hotcrm, n)));
  cpSync(hotcrm, app, { recursive: true, filter: (p) => !skip.has(p) });
  symlinkSync(join(hotcrm, 'node_modules'), join(app, 'node_modules'));
  const port = await freePort();
  const base = `http://localhost:${port}`;
  serverLog = join(work, 'server.log');
  const output = openSync(serverLog, 'w');
  server = spawn(join(app, 'node_modules', '.bin', 'objectstack'), ['dev', '-p', String(port), '--no-watch', '-d', `file:${join(work, 'demo.sqlite')}`], {
    cwd: app,
    detached: true, // its own process group, so teardown reaches the serve child too
    stdio: ['ignore', output, output], // a file, not a pipe: this process blocks while it runs demo-staff, and a full pipe would stall the server
    env: { ...process.env, NODE_ENV: 'development', OS_HOME: join(work, 'home'), FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  server.on('exit', () => { serverExited = true; });
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline && !serverExited) {
    const res = await fetch(`${base}/api/v1/ready`).catch(() => undefined);
    if (res?.ok) break;
    await sleep(500);
  }
  if (serverExited || Date.now() >= deadline) {
    throw new Refusal(4, `HotCRM did not come up on :${port}:\n${stripAnsi(readFileSync(serverLog, 'utf8')).split('\n').slice(-25).join('\n')}`);
  }
  log(`  HotCRM is up on :${port}, on a new database; staffing the demo organisation`);
  await run(join(app, 'node_modules', '.bin', 'tsx'), ['scripts/demo-staff.ts', '--url', base, '--seed-wait', '400'], { cwd: app, code: 4, what: 'demo-staff', timeout: 600_000 });
  return base;
}

// ── the film ─────────────────────────────────────────────────────────────────

const duration = async (file) => Number(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]));

async function checkFilm(file, total) {
  const { streams, format } = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const seconds = Number(format.duration);
  if (!audio) throw new Refusal(6, 'the film has no sound');
  if (video?.width !== SIZE.width || video?.height !== SIZE.height) throw new Refusal(6, `the film measures ${video?.width} x ${video?.height}, expected ${SIZE.width} x ${SIZE.height}`);
  if (seconds < SECONDS.min || seconds > SECONDS.max || Math.abs(seconds - total) > 0.5) throw new Refusal(6, `the film runs ${seconds.toFixed(1)} s; the story is ${total.toFixed(1)} s, and ${SECONDS.min}-${SECONDS.max} s is allowed`);
  log(`film  ${file}  ${video.width} x ${video.height}  ${seconds.toFixed(1)} s  ${(Number(format.size) / 1e6).toFixed(1)} MB`);
}

async function main() {
  const storyboard = JSON.parse(readFileSync(join(HERE, 'storyboard.json'), 'utf8'));
  const { out, hotcrm, executablePath } = await preflight(storyboard);
  log('→ tools');
  const [model, voices, font] = await Promise.all([PACKAGES.model, PACKAGES.voices, PACKAGES.font].map(fetchPackage));
  const python = await pythonEnv();

  const { chromium } = createRequire(join(hotcrm, 'package.json'))('@playwright/test');
  work = mkdtempSync(join(tmpdir(), 'product-demo-'));
  let browser;
  try {
    browser = await chromium.launch({ executablePath, args: ['--font-render-hinting=none', '--disable-gpu'] });

    log('→ HotCRM');
    const base = await bootHotcrm(hotcrm);
    const language = storyboard.languages[LANG];
    const shots = await captureStory({ browser, base, app: storyboard.app, persona: storyboard.persona, text: { id: LANG, ...language }, dir: work, log });
    await stopServer();

    log('→ narration and titles');
    const lines = join(work, 'lines.json');
    writeFileSync(lines, JSON.stringify(storyboard.scenes.map((s) => s.text[LANG].say)));
    const spoken = join(work, 'voice');
    await run(python, ['-I', join(HERE, 'narrate.py'), lines, spoken, '--shards', model, '--voices', join(voices, 'voices')], { what: 'narrate.py' });
    const takes = await Promise.all(storyboard.scenes.map(async (_, i) => { const file = join(spoken, `line-${i}.wav`); return { file, seconds: await duration(file) }; }));
    await drawTitles({
      browser, scenes: storyboard.scenes, lang: LANG, dir: work,
      font: join(font, 'files', 'inter-latin-opsz-normal.woff2'), icon: join(hotcrm, 'assets', 'icon.svg'),
    });

    log('→ film');
    const timeline = buildTimeline({ storyboard, lang: LANG, shots, voices: takes });
    const timelineFile = join(work, 'timeline.json');
    writeFileSync(timelineFile, JSON.stringify(timeline));
    const mix = join(work, 'mix.wav');
    await run(python, ['-I', join(HERE, 'soundtrack.py'), timelineFile, mix], { what: 'soundtrack.py' });
    const mastered = join(work, 'mastered.wav');
    await run('ffmpeg', ['-v', 'error', '-y', '-i', mix, '-af', 'loudnorm=I=-15:TP=-1.5:LRA=9', '-ar', '48000', mastered]);
    const film = join(work, 'film.mp4');
    await run(python, ['-I', join(HERE, 'compose.py'), timelineFile, film, '--audio', mastered, '--size', String(SIZE.width), '--fps', String(SIZE.fps)], { what: 'compose.py' });
    const target = join(out, `hotcrm-overview-${LANG}.mp4`);
    cpSync(film, target);
    await checkFilm(target, timeline.total);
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
