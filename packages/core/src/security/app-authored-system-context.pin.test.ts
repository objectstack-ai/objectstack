// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One constructor builds the system context of app-authored code.
 *
 * What an app's hook, action or job writes is judged as app automation, and the
 * judgement reads a mark on the context (`app-automation-elevation.ts`). The
 * mark is only as complete as the places that build the context, so this pin
 * holds the list of them, over every production source of the repository:
 *
 *  1. **Who builds it** — every call of `appAuthoredSystemContext`, and no
 *     production call of the bare marking primitive outside its own module.
 *  2. **Who starts app code** — every call of the seams app code runs through:
 *     the sandbox runner, the registered-action door, the hook api derivation,
 *     the declared functions, a job's pull, a flow run's data context.
 *  3. **Who writes a system context by hand** — every `isSystem: true` in the
 *     package that binds and runs app code (`packages/runtime`), and in every
 *     file of another package that is on list 1 or 2. Each is the platform's
 *     own, and says why.
 *
 *  4. **Who says whose body it is** — every call of the two functions that name
 *     an owner (`app-automation-owner.ts`). The owner lets an app's body insert
 *     into the app's own append-only object, so each place says which fact of
 *     the server it is read from.
 *
 * A new place on any list is red until it is added here with its reason. The
 * reason a new place that starts app code may give is that it builds the
 * context through the constructor, or takes one that was.
 *
 * It reads source text, not the flow of values. The real path of every form is
 * driven end to end in runtime
 * (`app-automation-identity-write-refusal.integration.test.ts`), which also
 * holds the sandbox's body kinds and the mark's kinds equal.
 *
 * ## How a place is found
 *
 * `git grep` over the authored `.ts` sources under `packages/` (tracked plus
 * untracked) is a prefilter; the verdict reads each hit with its comments
 * blanked (`scripts/js-comment-mask.mjs`), so prose is not a place. The scan
 * surface is the `packages/` `.ts` glob of this package's entry in
 * scripts/cross-package-test-inputs.mjs, which is also why this file is listed
 * in this package's `repo` vitest project.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The one code/prose separator, typed by its `.d.mts` sibling.
import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** …/packages/core/src/security → repo root */
const REPO_ROOT = resolve(HERE, '../../../..');

/** The same budget as the sibling scan pins in this directory. */
const SCAN_TIMEOUT_MS = 60_000;

/** One listed file: how many places it holds, and why each is right. */
type Rows = Readonly<Record<string, readonly [count: number, reason: string]>>;

const OWN_MODULE = 'packages/core/src/security/app-automation-elevation.ts';

/** 1. The calls of the constructor: the places that build app-authored code's system context. */
const BUILDERS: Rows = {
  [OWN_MODULE]: [1, 'the constructor itself'],
  'packages/objectql/src/engine-object-repository.ts': [1, "the action `ctx.api.object(x).execute(y)` dispatches: 'action'"],
  'packages/objectql/src/engine-scoped-context.ts': [3, "a hook's `runAs: 'system'`, the system context it inherits, its `sudo()`: 'hook'"],
  'packages/runtime/src/action-execution.ts': [1, "`buildActionExecutionContext`, the context every action door hands a body: 'action'"],
  'packages/runtime/src/job-execution-context.ts': [1, "`jobExecutionContext`, the context every run form of a job runs as: 'job'"],
};

/** The bare primitive re-marks a rebuilt context; nothing outside its module calls it. */
const PRIMITIVE_CALLERS: Rows = {
  [OWN_MODULE]: [2, 'its declaration, and `carryAppAutomationElevation`'],
};

/** 2. The seams app code is started through, and the places that call each. */
const STARTS: ReadonlyArray<{ seam: string; pattern: RegExp; prefilter: readonly string[]; rows: Rows }> = [
  {
    seam: 'the sandbox runner (a body)',
    pattern: /\brunner\.(?:run|runScript|evalExpression)\(/g,
    prefilter: ['runner.'],
    rows: {
      'packages/runtime/src/sandbox/body-runner.ts': [3, "a hook, an action and a job body; the hook's api is the engine's, the other two build theirs through the constructor"],
      'packages/runtime/src/sandbox/flow-script-runner.ts': [1, 'the script of a flow step: it is handed no `ctx.api`, so it has no context to write under'],
      'packages/runtime/src/sandbox/quickjs-job-worker.ts': [2, "the worker's half of a job body's run; `ctx.api` stays on the server's thread"],
      'packages/services/service-automation/src/builtin/script-body.ts': [1, "the `script` step's call of the runner above, through the service that holds it"],
    },
  },
  {
    seam: 'a sandbox runner built',
    pattern: /\bnew QuickJSScriptRunner\(/g,
    prefilter: ['new QuickJSScriptRunner('],
    rows: {
      'packages/runtime/src/app-artifact-handlers.ts': [3, 'the hook, action and job halves of the binder; each hands it to a body runner factory'],
      'packages/runtime/src/app-plugin.ts': [3, "the engine's default hook and action body runners, the same factories; and the runner of the scripts of flow steps, which get no `ctx.api`"],
      'packages/runtime/src/sandbox/quickjs-job-worker.ts': [1, 'the runner inside the job worker'],
    },
  },
  {
    seam: 'a registered action handler',
    pattern: /\.executeAction\(/g,
    prefilter: ['.executeAction('],
    rows: {
      'packages/objectql/src/engine-object-repository.ts': [1, '`ObjectRepository.execute`, under the constructor'],
      'packages/runtime/src/action-execution.ts': [4, "the two dispatchers; the action context's `api`, `engine` and `executionContext` are built from `buildActionExecutionContext`"],
    },
  },
  {
    seam: "a hook's data api",
    pattern: /\bnew ScopedContext\(|\.withRunAs\(|\bScopedContextFacet\.appAuthoredHookApi\b/g,
    prefilter: ['ScopedContext', 'withRunAs'],
    rows: {
      'packages/objectql/src/engine-compatibility-section.ts': [1, '`createContext`: takes the context it is given, and carries its mark across the parse'],
      'packages/objectql/src/engine-defaults-and-autonumbers.ts': [1, "`buildHookApi`: the write's own context; the hook binder derives an app hook's from it"],
      'packages/objectql/src/engine-object-repository.ts': [1, '`ObjectRepository.execute`, under the constructor'],
      'packages/objectql/src/engine-scoped-context.ts': [2, '`derive` (spreads, so keeps a mark) and `appAuthoredHookApi` (adds one)'],
      'packages/objectql/src/engine.ts': [1, "the app-authored hook api's member, which delegates to the facet"],
      'packages/objectql/src/hook-run-as.ts': [1, "a hook's declared `runAs`, through the api's own `withRunAs`"],
    },
  },
  {
    seam: 'the functions an app declares',
    pattern: /\bcollectBundleFunction(?:s|Entries)\(/g,
    prefilter: ['collectBundleFunction'],
    rows: {
      'packages/runtime/src/app-artifact-handlers.ts': [2, 'the hook and action binder, and the job binder, which hands a `handler` job `jobExecutionContext`'],
      'packages/runtime/src/app-plugin.ts': [3, 'the two declarations, and the one call between them; neither runs a function'],
    },
  },
  {
    seam: "a job's declared pull",
    pattern: /\b(?:pullConnectorSource|startConnectorSourcePull)\(\{/g,
    prefilter: ['pullConnectorSource(', 'startConnectorSourcePull('],
    rows: {
      'packages/runtime/src/app-artifact-handlers.ts': [1, "`pullJobRun`, the run both schedulers of a pull job hand the job service (the job binder, and `StoredPullJobsPlugin`), under `jobExecutionContext`"],
      'packages/runtime/src/pull-job-start.ts': [1, "a pull job a person starts now, under the same `jobExecutionContext`"],
    },
  },
  {
    seam: "a job's context",
    pattern: /\bjobExecutionContext\(/g,
    prefilter: ['jobExecutionContext('],
    rows: {
      'packages/runtime/src/app-artifact-handlers.ts': [2, "the `pull`'s `context` and the `handler`'s `executionContext`"],
      'packages/runtime/src/job-execution-context.ts': [1, 'its declaration'],
      'packages/runtime/src/pull-job-start.ts': [1, "the `context` of a pull a person starts now"],
      'packages/runtime/src/sandbox/body-runner.ts': [1, "the `body`'s `ctx.api`"],
    },
  },
  {
    seam: "a flow run's data context",
    pattern: /\bresolveRunDataContext\(/g,
    prefilter: ['resolveRunDataContext('],
    rows: {
      'packages/services/service-automation/src/builtin/crud-nodes.ts': [5, "the data nodes, `create_record` once per form (one record, a list); the run's context carries `flowRunId`, the flow's own provenance"],
      'packages/services/service-automation/src/engine.ts': [1, "`dataContextOf`: hands a plugin's step executor the context the data nodes write under, unchanged; the `approval_reassign` step acts under it"],
      'packages/services/service-automation/src/map-item-records.ts': [1, "the stored rows a `map` step's items name, read as the item's flow runs"],
      'packages/services/service-automation/src/plugin.ts': [1, "a run's own reads, under the same context"],
      'packages/services/service-automation/src/runtime-identity.ts': [1, 'its declaration'],
      'packages/services/service-automation/src/supplier-record-reads.ts': [1, "the rows a `map` step's items name, and those whose id a step hands to the flow it calls: read for each supplier of the run's values"],
    },
  },
];

/** 3. The system contexts written by hand in the files on this pin's surface: the platform's own, each with why. */
const HAND_WRITTEN: Rows = {
  [OWN_MODULE]: [2, 'the constructor: its result type and its result'],
  'packages/objectql/src/engine-defaults-and-autonumbers.ts': [1, "`buildHookApi` for a write with no context: the platform's; `appAuthoredHookApi` marks it for an app hook"],
  'packages/objectql/src/engine-scoped-context.ts': [2, "`sudo()`, marked through the constructor for an app-authored api, and `platformSystemApi`, the platform's own rows"],
  'packages/runtime/src/action-execution.ts': [1, 'a read of the stored action names'],
  'packages/runtime/src/domains/activation-gate.ts': [1, 'the activation row a door writes for its caller'],
  'packages/runtime/src/domains/keys.ts': [3, "the key door's own rows"],
  'packages/runtime/src/domains/mcp-door-locale.ts': [1, "a read of the caller's own user row: the language they saved"],
  'packages/runtime/src/domains/mcp-package-docs.ts': [1, "a read of the caller's user row"],
  'packages/runtime/src/domains/share-links.ts': [2, "the share-link door's own rows"],
  'packages/runtime/src/form-type-switch-boot-guard.ts': [2, 'boot reads of stored metadata'],
  'packages/runtime/src/job-execution-context.ts': [1, "the declared shape of a job's context (a type, built by the constructor)"],
  'packages/runtime/src/organization-ownership-boot-guard.ts': [2, 'boot reads of tenancy facts'],
  'packages/runtime/src/plugin-trusted-keys.ts': [1, "the trusted-key store's own rows"],
  'packages/runtime/src/sandbox/body-doors.ts': [2, "the mail and timeline doors' own reads: the record's existence, the mail log's count"],
  'packages/runtime/src/sandbox/body-runner.ts': [4, "the timeline door's one read of the record it names, and the time zone the body reads, each for an action with no envelope and for a job"],
  'packages/runtime/src/sandbox/flow-script-runner.ts': [1, "the time zone and currency the script of a flow step reads in a run that no user started"],
  'packages/runtime/src/security/actor-user.ts': [1, "a read of the actor's user row"],
  'packages/runtime/src/security/oauth-subject-ban.ts': [1, "a read of the subject's ban"],
  'packages/runtime/src/seed-locale.ts': [1, "a read of the organization's locale"],
  'packages/runtime/src/stored-pull-jobs.ts': [1, 'reads of the stored jobs and of the organization one names; the pull itself runs under `jobExecutionContext`'],
  'packages/services/service-automation/src/plugin.ts': [2, "the question which time zone `today()` has in a run, for its organization and user; only the zone is taken from the answer. And the read whether an account is banned, before a row is read for it"],
  'packages/services/service-automation/src/runtime-identity.ts': [1, "a `runAs: 'system'` run's data context, which `flowRunId` identifies"],
};

/** 4. The places that name an owner, and the server's fact each reads it from. */
const OWNER_NAMERS: Rows = {
  'packages/core/src/security/app-automation-owner.ts': [2, 'their declarations'],
  'packages/objectql/src/hook-binder.ts': [1, 'the package a hook is bound under (`app:PACKAGE`)'],
  'packages/objectql/src/plugin.ts': [2, "`package_id` of the row a stored hook, a stored action or a stored object's action is read from"],
  'packages/plugins/plugin-security/src/own-ledger-insert.ts': [2, "the object's side: the registry's owner of the object and its provenance"],
  'packages/runtime/src/app-artifact-handlers.ts': [2, 'the package a declared job is scheduled for'],
  'packages/runtime/src/pull-job-start.ts': [3, 'the package a pull is started for, once the registry holds the job as its own'],
  'packages/runtime/src/sandbox/body-runner.ts': [2, 'the package whose bundle the action or job body is bound from'],
  'packages/runtime/src/stored-pull-jobs.ts': [1, 'the package of the row a stored job is read from'],
  'packages/services/service-automation/src/flow-body-owner.ts': [3, 'the slot a flow is armed from: its package, the pair its override is stored in, or the stored row'],
};

/** `isSystem: true`, `'isSystem': true`, `ctx.isSystem = true`, `ctx['isSystem'] = true`. */
const SYSTEM_LITERAL = /\bisSystem\b['"]?\]?\s*(?::|=(?!=))\s*true\b/g;

function gitGrepFiles(pathspec: string, ...needles: string[]): string[] {
  let stdout: string;
  try {
    stdout = execFileSync(
      'git',
      ['grep', '--files-with-matches', '-z', '--untracked', '--text', '--fixed-strings',
        ...needles.flatMap((n) => ['-e', n]), '--', pathspec],
      { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
    );
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    // Exit 1 is "found nothing", which is data; anything else is a broken scan.
    if (failure.status === 1) return [];
    throw new Error(`git grep failed with status ${String(failure.status)}: ${failure.stderr ?? ''}`);
  }
  return stdout.split('\0').filter((line) => line.length > 0);
}

const isProductionSource = (path: string) =>
  path.includes('/src/')
  && !path.endsWith('.d.ts')
  && !/\.(test|spec|bench|test-support|testkit)\.ts$/.test(path)
  && !/\/(__tests__|__fixtures__)\//.test(path);

const code = new Map<string, string>();
/** The file's source with its comments blanked. */
function codeOf(file: string): string {
  let text = code.get(file);
  if (text === undefined) {
    text = maskComments(readFileSync(join(REPO_ROOT, file), 'utf8'));
    code.set(file, text);
  }
  return text;
}

/** How many times each production file holds `pattern`, in code. */
function census(files: readonly string[], pattern: RegExp): Record<string, number> {
  const found: Record<string, number> = {};
  for (const file of files.filter(isProductionSource)) {
    const count = [...codeOf(file).matchAll(pattern)].length;
    if (count > 0) found[file] = count;
  }
  return found;
}

const countsOf = (rows: Rows): Record<string, number> =>
  Object.fromEntries(Object.entries(rows).map(([file, [count]]) => [file, count]));

const EVERY_SOURCE = ':(glob)packages/**/*.ts';

describe("one constructor builds the system context of app-authored code", () => {
  it('every place that builds it is listed, and none marks a context any other way', () => {
    expect(census(gitGrepFiles(EVERY_SOURCE, 'appAuthoredSystemContext'), /\bappAuthoredSystemContext(?:<[^(]*>)?\(/g)).toEqual(countsOf(BUILDERS));
    expect(census(gitGrepFiles(EVERY_SOURCE, 'markAppAutomationElevation'), /\bmarkAppAutomationElevation(?:<[^(]*>)?\(/g)).toEqual(countsOf(PRIMITIVE_CALLERS));
  }, SCAN_TIMEOUT_MS);

  it.each(STARTS)('every place that starts app code through $seam is listed', ({ pattern, prefilter, rows }) => {
    expect(census(gitGrepFiles(EVERY_SOURCE, ...prefilter), pattern)).toEqual(countsOf(rows));
  }, SCAN_TIMEOUT_MS);

  it('every system context written by hand where app code is run is listed, and is the platform\'s own', () => {
    const elsewhere = [BUILDERS, ...STARTS.map((s) => s.rows)]
      .flatMap((rows) => Object.keys(rows))
      .filter((file) => !file.startsWith('packages/runtime/'));
    const files = [...new Set([...gitGrepFiles(':(glob)packages/runtime/**/*.ts', 'isSystem'), ...elsewhere])];
    expect(census(files, SYSTEM_LITERAL)).toEqual(countsOf(HAND_WRITTEN));
  }, SCAN_TIMEOUT_MS);

  it('every place that says whose body it is, is listed', () => {
    expect(census(gitGrepFiles(EVERY_SOURCE, 'shippedByPackage', 'storedInEnvironment'), /\b(?:shippedByPackage|storedInEnvironment)\(/g)).toEqual(countsOf(OWNER_NAMERS));
  }, SCAN_TIMEOUT_MS);

  it('CONTROL: the literal is read in each of its spellings, and a test of the flag is not one', () => {
    const spelled = ['{ isSystem: true }', "{ 'isSystem': true }", 'ctx.isSystem = true', "ctx['isSystem'] = true"];
    for (const s of spelled) expect([...s.matchAll(SYSTEM_LITERAL)], s).toHaveLength(1);
    for (const s of ['ctx.isSystem === true', 'ctx.isSystem == true', '{ isSystem: false }', 'isSystem?: boolean']) {
      expect([...s.matchAll(SYSTEM_LITERAL)], s).toHaveLength(0);
    }
  });
});
