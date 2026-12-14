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
 *   - the queue leg's own `run:` steps, read out of `.github/workflows/governed-surface-guard.yml` — every one but the
 *     self-tests, each run when its `if:` holds over the outputs written so far, the first failure ending the job —
 *     executed by `bash -e` in the head checkout (or the step's `working-directory`) with the runner's variables and
 *     a merge_group event payload;
 *   - a local HTTP server standing in for the GitHub API: one pull request, no reviews, no timeline, no comments.
 *
 * The verdict is the job's: the first failing step's exit code, or 0, with every step's output. The workflow text is the subject under test: the leg is
 * run as it is spelled, never as it is described.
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

/**
 * A step's `if:` evaluated for `event` (default `merge_group`): `||` of `&&` of the atoms this workflow spells —
 * `github.event_name` compared with a literal, and `steps.ID.outputs.KEY` compared with a literal, read from `outputs`
 * (a skipped step's output is '') — with parentheses. `&&` binds tighter than `||`, as in Actions. `null` (no `if:`)
 * is true. Any other atom, or an unbalanced parenthesis, THROWS, so the fixture never runs a leg it misread.
 */
export function conditionHolds(condition, outputs = {}, event = 'merge_group') {
  if (condition === null) return true;
  const atom = (text) => {
    const m = /^(github\.event_name|steps\.([\w-]+)\.outputs\.([\w-]+))\s*(==|!=)\s*'([^']*)'$/.exec(text.trim());
    if (!m) throw new Error(`the fixture cannot evaluate the condition atom: ${text}`);
    const value = m[1] === 'github.event_name' ? event : (outputs[m[2]]?.[m[3]] ?? '');
    return m[4] === '==' ? value === m[5] : value !== m[5];
  };
  // Split `text` on `op` at depth 0 only.
  const split = (text, op) => {
    const parts = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')') depth -= 1;
      if (depth < 0) throw new Error(`the fixture cannot evaluate an unbalanced condition: ${condition}`);
      if (depth === 0 && text.startsWith(op, i)) {
        parts.push(text.slice(from, i));
        from = i + op.length;
        i += op.length - 1;
      }
    }
    if (depth !== 0) throw new Error(`the fixture cannot evaluate an unbalanced condition: ${condition}`);
    parts.push(text.slice(from));
    return parts.map((p) => p.trim());
  };
  const evaluate = (text) => {
    const ors = split(text, '||');
    if (ors.length > 1) return ors.some(evaluate);
    const ands = split(text, '&&');
    if (ands.length > 1) return ands.every(evaluate);
    if (text.startsWith('(') && text.endsWith(')')) return evaluate(text.slice(1, -1).trim());
    return atom(text);
  };
  return evaluate(String(condition).trim());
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
    const id = /^ {8}id: (.*)$/m.exec(lines.join('\n'))?.[1]?.trim() ?? null;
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
    return { name, id, condition, env, workingDirectory, run };
  });
}

/**
 * The steps this fixture may execute: every `run:` step but the self-tests (the self-test is what runs this fixture).
 * Whether each one runs is decided as the job goes, by `conditionHolds` over the outputs written so far. Throws when
 * the workflow names no judgment step for the queue leg.
 */
export function queueLegCommands(text) {
  const steps = workflowSteps(text).filter((s) => s.run !== null && !/check-governed-queue-guard\.mjs --self-test/.test(s.run));
  if (!steps.some((s) => /check-governed-queue-guard\.mjs/.test(s.run) && !/--toolchain-needed/.test(s.run) && conditionHolds(s.condition, {}))) {
    throw new Error('the workflow runs no guard judgment on the queue leg');
  }
  return steps;
}

/** `${{ expr }}` in a step's env value, replaced from `known`; an expression it does not know throws. */
export function expandExpressions(value, known) {
  return String(value).replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr) => {
    if (!(expr in known)) throw new Error(`the fixture does not know the expression \${{ ${expr} }}`);
    return known[expr];
  });
}

/** `steps.ID.outputs.KEY` expressions for every output written so far. */
function stepOutputExpressions(outputs) {
  const known = {};
  for (const [id, values] of Object.entries(outputs)) for (const [k, v] of Object.entries(values)) known[`steps.${id}.outputs.${k}`] = v;
  return known;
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
 * Resolves `{ code, out, steps, outputs }` — the job's exit code, the output and names of every step run, and the
 * step outputs written — or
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
    // The job as Actions runs it: a step whose `if:` holds runs; the first failure ends the job with its code.
    const outputs = {};
    const outs = [];
    const ran = [];
    for (const step of commands) {
      if (!conditionHolds(step.condition, outputs)) continue;
      const env = { ...baseEnv };
      for (const [k, v] of Object.entries(step.env)) env[k] = expandExpressions(v, { ...known, ...stepOutputExpressions(outputs) });
      const outFile = join(dir, `output-${ran.length}`);
      writeFileSync(outFile, '');
      env.GITHUB_OUTPUT = outFile;
      const cwd = step.workingDirectory === null ? root : expandExpressions(step.workingDirectory, known);
      const result = await runBash(step.run, { cwd, env });
      ran.push(step.name);
      outs.push(`$ ${step.name}\n${result.out}`);
      if (step.id) {
        outputs[step.id] = Object.fromEntries(
          readFileSync(outFile, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
        );
      }
      if (result.code !== 0) return { code: result.code, out: outs.join('\n'), steps: ran, outputs };
    }
    return { code: 0, out: outs.join('\n'), steps: ran, outputs };
  } catch (error) {
    return { code: null, error: String(error?.message ?? error).split('\n')[0], out: '', steps: [] };
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}
