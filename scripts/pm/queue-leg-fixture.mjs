// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * queue-leg-fixture — the regression fixture for "the queue guard judges a change with the base's instruments"
 * (maintainer ruling 2026-11-21, option A). Self-test support for `check-governed-queue-guard.mjs`, which imports it
 * lazily from its `--self-test` only.
 *
 * It runs the merge-queue leg AS THE WORKFLOW SPELLS IT on a throwaway repository, offline:
 *
 *   - base: a copy of the instruments' `scripts/` and `.github/` (the tree the self-test runs from) plus an ADR;
 *   - head: one commit on top that drops register rows from `GOVERNED_SURFACES` and edits the surface one of them
 *     governs (or, for the control, edits an ungoverned file only);
 *   - the queue leg's own `run:` steps, read out of `.github/workflows/governed-surface-guard.yml` — every step that
 *     runs on `merge_group` before the self-test, and the judgment — executed by `bash -e` in the head checkout (or
 *     the step's `working-directory`) with the runner's variables and a merge_group event payload;
 *   - a local HTTP server standing in for the GitHub API: one pull request, no reviews, no timeline, no comments.
 *
 * The verdict is the judgment step's exit code and output. The workflow text is the subject under test, so a queue
 * leg that judged with the queued tree's own copy reads that copy's register and answers differently.
 */

import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitFreeEnv } from '../git-env.mjs';

/** The pull request number the fixture's merge group carries. */
export const FIXTURE_PULL = 4242;
/** The repository slug the fixture judges as. */
export const FIXTURE_SLUG = 'objectstack-ai/objectstack';
/** The ADR the governed head edits. */
export const FIXTURE_ADR = 'docs/adr/0001-fixture.md';
/** The register rows the governed head drops: the ADR row and the register's own row. */
export const FIXTURE_DROPPED_ROWS = Object.freeze(['adr', 'guard-register']);

const REGISTER = 'scripts/pm/check-governed-merges.mjs';

/** Does a step's `if:` admit the `merge_group` event? `null` for a condition this reader cannot judge. */
export function admitsMergeGroup(condition) {
  if (condition === null) return true;
  const c = condition.trim();
  if (c === "github.event_name != 'pull_request'" || c === "github.event_name == 'merge_group'") return true;
  // The toolchain question is asked on the pull_request leg only, so on the queue leg its output is empty.
  if (c === "steps.toolchain.outputs.needed != 'false'") return true;
  if (c === "github.event_name == 'pull_request'" || c.startsWith("github.event_name == 'pull_request' &&")) return false;
  return null;
}

/**
 * The workflow's steps as data: `{ name, condition, env, run }` per step, read off the TEXT (the job runs with no YAML
 * parser, and neither does its self-test). `run` is the step's shell, a block scalar un-indented; `env` maps a key to
 * its raw value; `condition` is the raw `if:` or null; `workingDirectory` the raw `working-directory:` or null.
 */
export function workflowSteps(text) {
  const at = String(text ?? '').indexOf('\n    steps:\n');
  if (at === -1) return [];
  const blocks = String(text).slice(at).split(/\n {6}- (?=\S)/).slice(1).map((b) => `- ${b}`);
  return blocks.map((block) => {
    const lines = block.split('\n').filter((l) => !/^\s*#/.test(l));
    const name = (/^- name: (.*)$/m.exec(lines.join('\n'))?.[1] ?? '(unnamed)').trim();
    const condition = /^(?:- | {8})if: (.*)$/m.exec(lines.join('\n'))?.[1]?.trim() ?? null;
    const env = {};
    const workingDirectory = /^ {8}working-directory: (.*)$/m.exec(lines.join('\n'))?.[1]?.trim() ?? null;
    let run = null;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^ {8}env:\s*$/.test(line)) {
        for (let j = i + 1; j < lines.length && /^ {10}\S/.test(lines[j]); j += 1) {
          const m = /^ {10}([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(lines[j]);
          if (m) env[m[1]] = m[2].trim();
        }
      }
      const r = /^(?:- | {8})run: (.*)$/.exec(line);
      if (r) {
        if (r[1].trim() === '|') {
          const body = [];
          for (let j = i + 1; j < lines.length && (/^ {10}/.test(lines[j]) || lines[j].trim() === ''); j += 1) body.push(lines[j].slice(10));
          run = body.join('\n').trim();
        } else {
          run = r[1].trim();
        }
      }
    }
    return { name, condition, env, workingDirectory, run };
  });
}

/**
 * The queue leg's steps this fixture executes, in order: every `run:` step admitting `merge_group` before the
 * self-test, then the judgment — the step admitting `merge_group` that runs the guard script with neither
 * `--self-test` nor `--toolchain-needed`. Throws on a condition `admitsMergeGroup` cannot judge, or when no
 * judgment step is found, so the fixture never runs a leg it misread.
 */
export function queueLegCommands(text) {
  const steps = workflowSteps(text);
  for (const s of steps) {
    if (admitsMergeGroup(s.condition) === null) throw new Error(`step "${s.name}" has an if: this fixture cannot judge: ${s.condition}`);
  }
  const queue = steps.filter((s) => admitsMergeGroup(s.condition) && s.run !== null);
  const selfTest = queue.findIndex((s) => /check-governed-queue-guard\.mjs --self-test/.test(s.run));
  if (selfTest === -1) throw new Error('the queue leg runs no guard self-test');
  const judgments = queue.filter((s) => /check-governed-queue-guard\.mjs/.test(s.run) && !/--self-test|--toolchain-needed/.test(s.run));
  if (judgments.length !== 1) throw new Error(`the queue leg runs ${judgments.length} judgment step(s), not one`);
  return [...queue.slice(0, selfTest), judgments[0]];
}

/** `${{ expr }}` in a step's env value, replaced from `known`; an expression it does not know throws. */
export function expandExpressions(value, known) {
  return String(value).replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr) => {
    if (!(expr in known)) throw new Error(`the fixture does not know the expression \${{ ${expr} }}`);
    return known[expr];
  });
}

function startApi(headSha) {
  const pull = {
    number: FIXTURE_PULL,
    body: '',
    labels: [],
    additions: 2,
    deletions: 1,
    changed_files: 2,
    head: { sha: headSha, ref: 'claude/fixture', repo: { full_name: FIXTURE_SLUG, fork: false } },
    base: { ref: 'main', repo: { full_name: FIXTURE_SLUG } },
  };
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (path === `/repos/${FIXTURE_SLUG}/pulls/${FIXTURE_PULL}`) return send(200, pull);
    if (
      path === `/repos/${FIXTURE_SLUG}/pulls/${FIXTURE_PULL}/reviews` ||
      path === `/repos/${FIXTURE_SLUG}/pulls/${FIXTURE_PULL}/files` ||
      path === `/repos/${FIXTURE_SLUG}/issues/${FIXTURE_PULL}/timeline` ||
      path === `/repos/${FIXTURE_SLUG}/issues/${FIXTURE_PULL}/comments` ||
      path === `/repos/${FIXTURE_SLUG}/issues/${FIXTURE_PULL}/labels`
    ) {
      return send(200, []);
    }
    return send(404, { message: 'Not Found' });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function runBash(script, { cwd, env }) {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-e', '-c', script], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? (signal ? 128 : 1), out });
    });
  });
}

/**
 * Build the fixture repository from `instrumentRoot` and run the queue leg of `workflowText` on it.
 * `head: 'governed'` drops `FIXTURE_DROPPED_ROWS` and edits `FIXTURE_ADR`; `head: 'clear'` edits `README.md` only.
 * Resolves `{ code, out, steps }` — the judgment's exit code and the combined output of every step run — or
 * `{ code: null, error }` when the fixture itself could not be built or read.
 */
export async function runQueueLegFixture({ instrumentRoot, workflowText, head = 'governed' }) {
  const dir = mkdtempSync(join(tmpdir(), 'governed-queue-leg-'));
  const root = join(dir, 'repo');
  const runner = join(dir, 'runner');
  let server = null;
  try {
    const commands = queueLegCommands(workflowText);
    const g = (...rest) =>
      execFileSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...rest], {
        cwd: existsSync(root) ? root : dir,
        encoding: 'utf8',
        env: gitFreeEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    const put = (rel, text) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text, 'utf8');
    };
    g('init', '-q', root);
    mkdirSync(runner, { recursive: true });
    for (const tree of ['scripts', '.github']) {
      cpSync(join(instrumentRoot, tree), join(root, tree), { recursive: true, filter: (src) => !src.split(/[\\/]/).includes('node_modules') });
    }
    put('README.md', 'fixture\n');
    put(FIXTURE_ADR, '# Fixture ADR\n');
    g('add', '-A');
    g('commit', '-qm', 'chore: base');
    const baseSha = g('rev-parse', 'HEAD').trim();
    if (head === 'governed') {
      const text = readFileSync(join(root, REGISTER), 'utf8').split('\n');
      const rowLine = new RegExp(`^\\s*Object\\.freeze\\(\\{ id: '(?:${FIXTURE_DROPPED_ROWS.join('|')})',`);
      const kept = text.filter((l) => !rowLine.test(l));
      if (kept.length !== text.length - FIXTURE_DROPPED_ROWS.length) throw new Error(`the register rows ${FIXTURE_DROPPED_ROWS.join(', ')} were not found one line each`);
      put(REGISTER, kept.join('\n'));
      put(FIXTURE_ADR, '# Fixture ADR\n\nEdited.\n');
    } else {
      put('README.md', 'fixture\nedited\n');
    }
    g('add', '-A');
    g('commit', '-qm', `docs: fixture edit (#${FIXTURE_PULL})`);
    const headSha = g('rev-parse', 'HEAD').trim();

    server = await startApi(headSha);
    const event = join(dir, 'event.json');
    writeFileSync(
      event,
      JSON.stringify({ merge_group: { base_sha: baseSha, head_sha: headSha, base_ref: 'refs/heads/main', head_ref: `refs/heads/gh-readonly-queue/main/pr-${FIXTURE_PULL}-${baseSha}` } }),
    );
    const known = { 'github.event.merge_group.base_sha': baseSha, 'secrets.GITHUB_TOKEN': 'fixture-token', 'runner.temp': runner };
    const baseEnv = {
      ...gitFreeEnv(),
      GITHUB_EVENT_NAME: 'merge_group',
      GITHUB_EVENT_PATH: event,
      GITHUB_REPOSITORY: FIXTURE_SLUG,
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
      GITHUB_WORKSPACE: root,
      RUNNER_TEMP: runner,
    };
    delete baseEnv.GITHUB_STEP_SUMMARY;
    delete baseEnv.GH_TOKEN;
    let last = { code: null, out: '' };
    const outs = [];
    for (const step of commands) {
      const env = { ...baseEnv };
      for (const [k, v] of Object.entries(step.env)) env[k] = expandExpressions(v, known);
      const cwd = step.workingDirectory === null ? root : expandExpressions(step.workingDirectory, known);
      last = await runBash(step.run, { cwd, env });
      outs.push(`$ ${step.name}\n${last.out}`);
      if (last.code !== 0 && step !== commands[commands.length - 1]) {
        return { code: null, error: `step "${step.name}" exited ${last.code}`, out: outs.join('\n'), steps: commands.map((s) => s.name) };
      }
    }
    return { code: last.code, out: outs.join('\n'), steps: commands.map((s) => s.name) };
  } catch (error) {
    return { code: null, error: String(error?.message ?? error).split('\n')[0], out: '', steps: [] };
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}
