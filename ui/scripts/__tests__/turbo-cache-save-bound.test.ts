import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

import { rootCiPath, UI_JOBS, UI_LIVE_E2E } from './helpers/root-ci';

/**
 * objectui#6577 — cache bookkeeping voided a verdict the gate had already
 * recorded; objectstack#25869 — the root ui jobs that objectui's CI became.
 *
 * On 2026-08-26 the merge-group build of objectui#6571 was ejected from the
 * queue with `CI_FAILURE` while every substantive check passed. All 21 real
 * steps of objectui's `Type Check` job succeeded, and then `Post Turbo Cache`,
 * the save phase of `actions/cache@v6`, spent 13m09s inside the upload and was
 * still there when the job's ceiling fired. The job went `cancelled`, the merge
 * queue cannot tell `cancelled` from `failure`, and a pull request that had
 * passed was dequeued. The same job on the same head thirteen minutes earlier
 * saved its cache in ONE SECOND: a transient, not a property of the workflow.
 *
 * The ordering is the whole point: a job's verdict is recorded by its command
 * steps, and everything after them is bookkeeping, which must be bounded and
 * must not be able to speak for the code. objectui pinned that on its own
 * `type-check` job. The port to the objectstack monorepo's root `ci.yml`
 * (objectstack#25697) carried the jobs over on combined `actions/cache` steps
 * and unbounded saves, and objectstack#25879 retired this file with the nested
 * workflow it read; objectstack#25869 bounded the root jobs' saves and
 * restores it here, by path, over every ui job and `ui-deps`, the job that
 * builds the seven @objectstack packages once per run for the other four.
 *
 * Why this needs a pin at all — the fix is invisible when reverted. Folding a
 * split back into one `actions/cache` step, or dropping either key from a
 * save, restores the defect with nothing going red: the cache still works,
 * every run still passes, and the next transient upload stall cancels the next
 * green check (objectui#3009, #3181, #3494: "looks like enforcement, isn't").
 *
 * Deliberately NOT asserted: that a restore is bounded. A restore stall fails
 * BEFORE any verdict exists — a gate that did not run, which is honest.
 */

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  id?: string;
  if?: string;
  'timeout-minutes'?: number;
  'continue-on-error'?: boolean;
  with?: Record<string, string>;
  env?: Record<string, string>;
}
interface Job {
  name?: string;
  needs?: string | string[];
  if?: string;
  'timeout-minutes'?: number;
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  steps: Step[];
}

const workflow = parseYaml(fs.readFileSync(rootCiPath, 'utf8')) as { jobs: Record<string, Job> };

/** The job that builds the seven packages once and hands them to the four. */
const DEPS_JOB = 'ui-deps';
const CACHE_JOBS = [DEPS_JOB, ...Object.values(UI_JOBS)];

/**
 * Each job's ceiling as derived beside it in ci.yml. A pin, not a restatement
 * of a derivation: moving one is a decision that re-derives it there and moves
 * it here in the same commit.
 *   - type-check-ui: the value it was ported with; objectui's own rule here
 *     was "does not rise" (#6577's ruled-out non-fix).
 *   - lint-ui, build-e2e-ui: #25869 row F13, the ceiling comment above lint-ui.
 *   - ui-deps: the derivation on that job.
 *   - live-e2e-ui-first: the derivation on that lane, by the lint-ui rule over
 *     its first population, `main`'s push and schedule runs plus the
 *     merge-queue runs (objectstack#27228).
 *   - live-e2e-ui-second: lower, so that a stopped first attempt and a hung
 *     second end inside the 60 minutes the merge queue waits; the arithmetic is
 *     beside it (objectstack#44409).
 *     Neither saves a cache, so they are not among `CACHE_JOBS`; the last
 *     describe below holds the rest of that lane.
 */
const CEILINGS: Record<string, number> = {
  [DEPS_JOB]: 25,
  [UI_JOBS.typeCheck]: 40,
  [UI_JOBS.lint]: 40,
  [UI_JOBS.buildE2e]: 35,
  [UI_LIVE_E2E.first]: 45,
  [UI_LIVE_E2E.second]: 30,
};

/** The pinned jobs whose ceiling in `wf` is not the pinned value, as `key: found ≠ pinned`. */
function movedCeilings(wf: { jobs: Record<string, Job> }): string[] {
  return Object.entries(CEILINGS)
    .filter(([key, pinned]) => wf.jobs[key]?.['timeout-minutes'] !== pinned)
    .map(([key, pinned]) => `${key}: ${wf.jobs[key]?.['timeout-minutes']} ≠ ${pinned}`);
}

function job(key: string): Job {
  const found = workflow.jobs[key];
  expect(found, `ci.yml must still define a \`${key}:\` job`).toBeDefined();
  // Non-vacuity: every assertion below scans this step list, so a parse that
  // collapsed it to nothing would make all of them pass while reading nothing.
  expect(found.steps.length, `the \`${key}\` job parsed to implausibly few steps`).toBeGreaterThan(5);
  return found;
}

const isSave = (s: Step) => (s.uses ?? '').startsWith('actions/cache/save@');
const isRestore = (s: Step) => (s.uses ?? '').startsWith('actions/cache/restore@');
const BUILD_STEP = 'Build the @objectstack packages objectui consumes';
const DOWNLOAD_STEP = 'Download the @objectstack packages objectui consumes';

describe('root ci.yml — the ui jobs\' cache saves are bounded and non-fatal (objectui#6577)', () => {
  it('reads the saves it is about', () => {
    // Non-vacuity for the per-save cases below: ui-deps saves the turbo seed
    // and the pnpm store; type-check-ui and lint-ui save their turbo seeds.
    const saves = CACHE_JOBS.flatMap((key) => job(key).steps.filter(isSave));
    expect(saves.length, 'the five ui jobs declare implausibly few cache saves').toBeGreaterThanOrEqual(4);
    expect(
      job(UI_JOBS.typeCheck).steps.filter((s) => isSave(s) && s.with?.path === '.turbo/cache').length,
      'the `type-check-ui` job must save `.turbo/cache` through exactly one `actions/cache/save` step',
    ).toBe(1);
  });

  it.each(CACHE_JOBS)('%s saves through MAIN-phase steps, never the combined action', (key) => {
    // Combined `actions/cache` declares `post: dist/save/index.js`: its save is
    // a step the RUNNER generates at job end, and no workflow syntax attaches
    // `timeout-minutes` or `continue-on-error` to a generated post step.
    // Splitting is the only way the keys below can exist at all.
    const combined = job(key)
      .steps.filter((s) => /^actions\/cache@/.test(s.uses ?? ''))
      .map((s) => s.name ?? '(unnamed)');
    expect(
      combined,
      `the \`${key}\` job is back on the combined \`actions/cache\` action:\n` +
        combined.map((n) => `  - ${n}`).join('\n') +
        '\n\nIts save runs as a runner-generated POST step, which cannot carry `timeout-minutes` or ' +
        '`continue-on-error`, so an upload stall runs the job into its ceiling and cancels a check ' +
        'that had already passed (objectui#6577). Use `actions/cache/restore` plus a bounded ' +
        '`actions/cache/save`.',
    ).toEqual([]);
  });

  it.each(CACHE_JOBS)('%s bounds every save, and no failed save speaks for the code', (key) => {
    for (const save of job(key).steps.filter(isSave)) {
      expect(
        typeof save['timeout-minutes'],
        `\`${key}\` › "${save.name}" must declare \`timeout-minutes\`: it is the only thing between a ` +
          'stalled upload and the job ceiling, and the ceiling reports `cancelled` (objectui#6577).',
      ).toBe('number');
      expect(
        save['continue-on-error'],
        `\`${key}\` › "${save.name}" must declare \`continue-on-error: true\`. Without it the bound only ` +
          'trades a `cancelled` check for a red one, and a cache that failed to upload says nothing ' +
          'about the code under test.',
      ).toBe(true);
    }
  });

  it.each(CACHE_JOBS)('%s leaves the verdict at least as much ceiling as bookkeeping can take', (key) => {
    const j = job(key);
    const ceiling = j['timeout-minutes'];
    expect(typeof ceiling, `the \`${key}\` job must declare \`timeout-minutes\``).toBe('number');
    for (const save of j.steps.filter(isSave)) {
      expect(
        (save['timeout-minutes'] as number) * 2,
        `\`${key}\` › "${save.name}" may run for ${save['timeout-minutes']} of the job's ${ceiling} ` +
          'minutes; a bound that large can still starve the checking steps and cancel the job.',
      ).toBeLessThanOrEqual(ceiling as number);
    }
  });

  it.each(CACHE_JOBS)('%s saves AFTER every command step — bookkeeping follows the verdict', (key) => {
    const steps = job(key).steps;
    // The prune before a seed save is bookkeeping too, and a `run:` step; the
    // verdict is the last command that is neither.
    const lastCommand = steps
      .map((s) => s.run !== undefined && !/prune-turbo-cache\.mjs/.test(s.run))
      .lastIndexOf(true);
    expect(lastCommand, `the \`${key}\` job must still run commands`).toBeGreaterThan(-1);
    for (const save of steps.filter(isSave)) {
      expect(
        steps.indexOf(save),
        `\`${key}\` › "${save.name}" must come after the job's last command step, ` +
          `"${steps[lastCommand].name}": everything after it is bookkeeping, and that ordering is ` +
          'what makes the save safe to bound and safe to lose (objectui#6577).',
      ).toBeGreaterThan(lastCommand);
    }
  });

  it.each(CACHE_JOBS)('%s still caches what the combined step did', (key) => {
    // Same path, same key, and the save skipped on an exact hit of the
    // restore's primary key — which is how the combined action decided.
    const steps = job(key).steps;
    for (const save of steps.filter(isSave)) {
      const restores = steps.filter((s) => isRestore(s) && s.with?.path === save.with?.path);
      expect(restores.length, `\`${key}\` › "${save.name}" saves a path no step restores`).toBe(1);
      const [restore] = restores;
      expect(
        save.with?.key,
        `\`${key}\` › "${save.name}" must write the key "${restore.name}" asks for, or every run misses`,
      ).toBe(restore.with?.key);
      expect(restore.id, `\`${key}\` › "${restore.name}" needs an \`id\` for the save's guard`).toBeTruthy();
      expect(
        save.if ?? '',
        `\`${key}\` › "${save.name}" must skip on an exact hit of the primary key — ` +
          `\`steps.${restore.id}.outputs.cache-hit != 'true'\`; without it every re-run re-uploads a ` +
          'cache that already exists.',
      ).toContain(`steps.${restore.id}.outputs.cache-hit != 'true'`);
    }
  });

  it.each(Object.entries(CEILINGS))('%s keeps its derived ceiling of %i minutes', (key, ceiling) => {
    // Raising a ceiling does not fix a hung save: the hang runs longer and the
    // check still reports `cancelled` (objectui#6577, objectui#7048). Moving
    // one is a deliberate act: re-derive it beside the job, move it here.
    expect(job(key)['timeout-minutes'], `the \`${key}\` job ceiling moved`).toBe(ceiling);
    expect(movedCeilings(workflow).filter((m) => m.startsWith(`${key}:`))).toEqual([]);
  });

  it('the ceiling pin fires on a moved Live E2E UI ceiling — the control', () => {
    // The value it carried before the re-derivation, and a job that lost its
    // ceiling altogether: each must read as moved, and nothing else may.
    const moved = structuredClone(workflow);
    moved.jobs[UI_LIVE_E2E.first]['timeout-minutes'] = 40;
    expect(movedCeilings(moved)).toEqual([`${UI_LIVE_E2E.first}: 40 ≠ 45`]);
    delete moved.jobs[UI_LIVE_E2E.first]['timeout-minutes'];
    expect(movedCeilings(moved)).toEqual([`${UI_LIVE_E2E.first}: undefined ≠ 45`]);
    // The second attempt's own ceiling: back at the first one's, which the
    // merge queue's window does not hold twice.
    const second = structuredClone(workflow);
    second.jobs[UI_LIVE_E2E.second]['timeout-minutes'] = 45;
    expect(movedCeilings(second)).toEqual([`${UI_LIVE_E2E.second}: 45 ≠ 30`]);
    expect(movedCeilings(workflow)).toEqual([]);
  });
});

describe('root ci.yml — ui-deps builds the seven packages once for the ui jobs (objectstack#25869)', () => {
  const deps = () => job(DEPS_JOB);
  const step = (key: string, name: string) => {
    const found = job(key).steps.filter((s) => s.name === name);
    expect(found.length, `the \`${key}\` job must carry exactly one "${name}" step`).toBe(1);
    return found[0];
  };
  /** The build command with the carrier-only flags taken off. */
  const buildCommand = (run: string) =>
    run
      .replace(/\s*\\?\n?\s*--summarize --log-file=\S+/, '')
      .replace(/\s+/g, ' ')
      .trim();
  const upload = () => {
    const found = deps().steps.filter((s) => (s.uses ?? '').startsWith('actions/upload-artifact@'));
    expect(found.length, '`ui-deps` must upload exactly one artifact').toBe(1);
    return found[0];
  };

  it('runs whenever any ui job runs', () => {
    // The union of the four conditions is Type Check UI's: Test UI and Lint UI
    // run on a subset of it, and so does Build & E2E UI, which is that union
    // narrowed by the covered conjunct (it skips on a push that borrowed the
    // queue's verdict, objectstack#31519). ui-deps keeps the union.
    expect(deps().if).toBe(job(UI_JOBS.typeCheck).if);
    expect(job(UI_JOBS.buildE2e).if).toBe(
      String(job(UI_JOBS.typeCheck).if).replace(/ \}\}$/, " && needs.queue-verdict.outputs.covered != 'true' }}"),
    );
  });

  it('hands over the pruned turbo cache, only when the prune found the build', () => {
    const up = upload();
    expect(up.with?.path?.replace(/\/$/, '')).toBe('.turbo/cache');
    expect(up.if ?? '').toContain("steps.prune-turbo-cache.outputs.save == 'true'");
    const steps = deps().steps;
    expect(steps.indexOf(up), 'the upload must follow the build').toBeGreaterThan(
      steps.indexOf(step(DEPS_JOB, BUILD_STEP)),
    );
  });

  it.each(Object.values(UI_JOBS))('%s waits for ui-deps without letting its result skip the job', (key) => {
    const j = job(key);
    const needs = Array.isArray(j.needs) ? j.needs : [j.needs];
    expect(needs).toContain(DEPS_JOB);
    // A job whose `if:` names no status function is SKIPPED when a job it
    // needs did not succeed. `!cancelled()` is what keeps a red or skipped
    // ui-deps from silently skipping a required ui check.
    expect(j.if ?? '', `the \`${key}\` job's \`if:\` must start with \`!cancelled()\``).toMatch(/^\$\{\{ !cancelled\(\) && /);
  });

  it.each(Object.values(UI_JOBS))('%s downloads the build fail-open, before the step that replays it', (key) => {
    const download = step(key, DOWNLOAD_STEP);
    expect(download.uses ?? '').toMatch(/^actions\/download-artifact@/);
    expect(download.with?.name, 'the download must name the artifact ui-deps uploads').toBe(upload().with?.name);
    expect(download.with?.path).toBe('.turbo/cache');
    expect(
      download['continue-on-error'],
      'no artifact must mean "build cold", never a red or skipped ui check',
    ).toBe(true);
    const steps = job(key).steps;
    expect(steps.indexOf(download)).toBeLessThan(steps.indexOf(step(key, BUILD_STEP)));
  });

  it.each(Object.values(UI_JOBS))('%s builds the closure ui-deps built, so every task replays', (key) => {
    // Filters do not enter a task hash, but a filter one side lacks is a task
    // the other never built: it would build cold in every ui job again.
    expect(buildCommand(step(key, BUILD_STEP).run ?? '')).toBe(buildCommand(step(DEPS_JOB, BUILD_STEP).run ?? ''));
  });
});

/**
 * objectstack#44409: the closure build of one queue run took 38 min 47 s on a
 * slow machine, the job died at its ceiling, and a sound pull request left the
 * merge queue. The build now runs under a limit of its own; only when that
 * limit ended it does a second job run the same steps on another machine, and
 * the required `Live E2E UI` reads the two. The two scripts below are taken out
 * of ci.yml and RUN, so what is judged is what the runner executes.
 */
describe('root ci.yml: Live E2E UI gives a machine too slow to build one replacement (objectstack#44409)', () => {
  const liveJob = (key: string): Job => {
    const found = workflow.jobs[key];
    expect(found, `ci.yml must still define a \`${key}:\` job`).toBeDefined();
    return found;
  };
  const first = liveJob(UI_LIVE_E2E.first);
  const second = liveJob(UI_LIVE_E2E.second);
  const verdict = liveJob(UI_LIVE_E2E.verdict);
  const LIVE_BUILD = 'Build the workspace backend and the @objectstack packages objectui consumes';
  const NOT_STOPPED = "steps.build.outputs.over_limit != 'true'";
  const build = first.steps.find((s) => s.name === LIVE_BUILD) as Step;

  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-e2e-ui-'));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('runs one text in both attempts, on two machines', () => {
    expect(first.steps.length, 'the lane parsed to implausibly few steps').toBeGreaterThan(10);
    expect(second.steps).toEqual(first.steps);
    expect(second.env).toEqual(first.env);
    expect(second.outputs).toEqual(first.outputs);
  });

  it('starts the second attempt on the first one\'s word alone, and carries both in the required name', () => {
    const word = `needs.${UI_LIVE_E2E.first}.outputs.build_over_limit == 'true'`;
    expect(second.if).toContain(` && needs.${UI_LIVE_E2E.first}.result == 'success' && ${word} }}`);
    expect(first.outputs?.build_over_limit).toBe('${{ steps.build.outputs.over_limit }}');
    expect(first.outputs?.specs_passed).toBe('${{ steps.specs.outputs.passed }}');
    expect(verdict.name).toBe('Live E2E UI');
    // `always()`: a job that skips under a required name counts as passed. The
    // other term is the push that borrowed the queue's verdict (#31519).
    expect(verdict.if).toBe("always() && needs.queue-verdict.outputs.covered != 'true'");
    expect(verdict.steps.map((s) => s.uses).filter(Boolean), 'the verdict job installs and builds nothing').toEqual([]);
    // The skip the verdict calls right is the first attempt's own condition.
    const owed = verdict.steps[0].env?.LANE_OWED ?? '';
    expect(first.if).toBe(owed.replace('${{ ', '${{ !cancelled() && ').replace(/ \}\}$/, " && needs.queue-verdict.outputs.covered != 'true' }}"));
  });

  it('skips every later step once the limit ended the build, and retries no spec', () => {
    const later = first.steps.slice(first.steps.indexOf(build) + 1);
    expect(later.length).toBeGreaterThan(5);
    const unguarded = later.filter((s) => !(s.if ?? '').includes(NOT_STOPPED)).map((s) => s.name);
    expect(unguarded).toEqual([]);
    const specs = later.filter((s) => s.id === 'specs');
    expect(specs.map((s) => s.run)).toEqual([
      'pnpm --dir ui run test:e2e:live:ci --retries 0\necho "passed=true" >> "$GITHUB_OUTPUT"\n',
    ]);
  });

  // The limit is GNU `timeout` in a session of its own; the lane runs on Linux only.
  describe.runIf(process.platform === 'linux')('the build step, run with a stand-in for pnpm', () => {
    /** The pids under `list` that still run: a zombie nobody reaped does not. */
    const alive = (list: string): string[] =>
      (fs.existsSync(list) ? fs.readFileSync(list, 'utf8').trim().split('\n') : []).filter((pid) => {
        try {
          return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
        } catch {
          return false;
        }
      });
    /** Runs the step with `pnpm` replaced by `body`, as GitHub runs it: `bash -e`. */
    const run = (body: string, jobKey: string, limit: string) => {
      const at = fs.mkdtempSync(path.join(dir, 'build-'));
      const pids = path.join(at, 'pids');
      const output = path.join(at, 'output');
      fs.writeFileSync(output, '');
      fs.writeFileSync(path.join(at, 'step.sh'), build.run ?? '');
      fs.writeFileSync(path.join(at, 'pnpm'), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
      const result = spawnSync('bash', ['-e', path.join(at, 'step.sh')], {
        encoding: 'utf8',
        timeout: 30_000,
        env: {
          ...process.env,
          PATH: `${at}:${process.env.PATH}`,
          RUNNER_TEMP: at,
          RUNNER_NAME: 'a test',
          GITHUB_JOB: jobKey,
          GITHUB_OUTPUT: output,
          BUILD_LIMIT: limit,
          PIDS: pids,
        },
      });
      return { status: result.status, stdout: result.stdout, output: fs.readFileSync(output, 'utf8').trim(), alive: alive(pids), pids };
    };
    // Two children as turbo's tasks are: each in its own process group (`set
    // -m`), one of them deaf to TERM.
    const SLOW = [
      'set -m',
      'sleep 300 & echo $! >> "$PIDS"',
      '( trap "" TERM; while :; do sleep 1; done ) & echo $! >> "$PIDS"',
      'wait',
    ].join('\n');

    it('is limited to 15 minutes', () => {
      expect(build.env?.BUILD_LIMIT).toBe('15m');
    });

    it('stopped at the limit, first attempt: says so, is not red, leaves no process', () => {
      const r = run(SLOW, UI_LIVE_E2E.first, '2s');
      expect(fs.readFileSync(r.pids, 'utf8').trim().split('\n'), 'the stand-in started both children').toHaveLength(2);
      expect([r.status, r.output, r.alive]).toEqual([0, 'over_limit=true', []]);
    });

    it('stopped at the limit, second attempt: red, leaves no process', () => {
      const r = run(SLOW, UI_LIVE_E2E.second, '1s');
      expect([r.status, r.output, r.alive]).toEqual([1, 'over_limit=true', []]);
    });

    it.each([
      ['a build that fails', 'exit 7', 7, ''],
      ['a build that fails just before the limit', 'sleep 2; exit 7', 7, ''],
      ['a build that itself exits with the status `timeout` uses', 'exit 124', 124, ''],
      ['a build that prints the words `timeout` uses', 'echo "timeout: sending signal TERM" >&2; exit 7', 7, ''],
      ['a build that passes', 'echo "$*"', 0, 'over_limit=false'],
    ])('%s keeps its own result', (_, body, status, output) => {
      const r = run(body, UI_LIVE_E2E.first, '3s');
      expect([r.status, r.output]).toEqual([status, output]);
      if (status === 0) expect(r.stdout).toContain('exec turbo run build --concurrency=4 --filter=@objectstack/cli... ');
    });
  });

  it('the required name is green in three cases of all the words it can read, and red in every other', () => {
    const RESULTS = ['success', 'failure', 'cancelled', 'skipped', 'abandoned', ''];
    const WORDS: Array<[string, string[]]> = [
      ['FILTER', ['success', 'failure', '']],
      ['LANE_OWED', ['true', 'false', '']],
      ['FIRST', RESULTS],
      ['FIRST_OVER_LIMIT', ['true', 'false', 'unknown', '']],
      ['FIRST_PASSED', ['true', '']],
      ['SECOND', RESULTS],
      ['SECOND_PASSED', ['true', '']],
    ];
    expect(Object.keys(verdict.steps[0].env ?? {}), 'every word the step reads is in the table').toEqual(WORDS.map(([name]) => name));
    const rows = WORDS.reduce<string[][]>((all, [, values]) => all.flatMap((row) => values.map((v) => [...row, v])), [[]]);
    expect(rows).toHaveLength(3 * 3 * 6 * 4 * 2 * 6 * 2);

    const script = path.join(dir, 'verdict.sh');
    fs.writeFileSync(script, verdict.steps[0].run ?? '');
    const names = WORDS.map(([name]) => name).join(' ');
    // One bash for all the rows: a subshell per row, so the script's own `exit` ends the row alone.
    const driver = `script=$(<"$1"); while IFS='|' read -r ${names} _; do if (eval "$script") >/dev/null; then echo "$${WORDS.map(([name]) => name).join('|$')}"; fi; done; echo end`;
    const result = spawnSync('bash', ['-c', driver, 'verdict', script], {
      encoding: 'utf8',
      input: rows.map((row) => `${row.join('|')}|.\n`).join(''),
      timeout: 60_000,
    });
    expect(result.stderr).toBe('');
    expect(result.stdout.trim().split('\n')).toEqual([
      'success|true|success|true||success|true', // too slow to build, then a pass on the second machine
      'success|true|success|false|true|skipped|', // a pass on the first machine, the ordinary run
      'success|false|skipped|||skipped|', // the diff does not reach the lane
      'end',
    ]);
  }, 60_000);
});
