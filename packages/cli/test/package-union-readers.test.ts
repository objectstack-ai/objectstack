// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 50 — spawns the real producer once per single-cause fixture: nine CLI spawns across three beforeAll hooks, each a distinct triple (`os build`, `os validate`, `os lint --strict`, `os i18n check`, `os i18n extract` over five fixtures); slowest CI reading 32.22 s (run 40447801748) of the three scheduled CI runs after the oclif test manifest (PR #26256: 40392443783, 40424746941, 40447801748), x 1.25, rounded up

/**
 * #22238 / #22189 — the CLI readers that judged only a multi-package
 * artifact's TOP LEVEL, measured through the real commands.
 *
 * `composeStacks([a, b], { manifest: 'preserve' })` emits each definition once,
 * inside the body of the package that owns it (ADR-0130 D4, 2026-09-22
 * addendum): the top level keeps `manifest`, `packages` and `i18n`, and nothing
 * a package owns. Every reader below looked at that top level alone, so on a
 * two-package app it judged nothing and answered clean. The same app shipped
 * as ONE `defineStack` was judged in full. Measured before the fix, on these
 * fixtures:
 *
 *     two packages                         one package (control)
 *     os validate / os build  exit 0       exit 1  Capability provider check failed
 *     hierarchy-security advisory absent   printed
 *     os lint --strict        exit 0       exit 1  i18n/missing-object
 *     os i18n check           0 keys       8 keys, 1 missing
 *     os i18n extract         0 app keys   6 app keys per locale
 *     undeclared-key warning  absent       in `--json` warnings
 *
 * Each case pairs the two-package shape with the one-package control, which is
 * what makes it a pin rather than a smoke test: a reader that refused every
 * `packages[]` stack would satisfy a lone failing case. The controls also hold
 * single-package output unchanged.
 *
 * Spawned because the exit code and the `--json` payload are the contract a CI
 * pipeline reads, and the readers sit inside oclif command bodies. That puts
 * this file in the integration tier (`packages/cli/vitest-tiers.ts`), which
 * runs on every PR. ⛔ Not named `*.e2e.test.ts`: that name moves a file to the
 * nightly tier (`vitest.config.ts`), and these pins must gate the merge. The
 * spawn count is kept to what the pins need. The enumeration of every such
 * reader is pinned at the source level in `test/normalized-call-sites.test.ts`,
 * and the preflight's attribution rule in `test/capability-preflight.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CLI, childEnv } from './helpers/serve-process.js';
import { linkSpec } from './helpers/define-stack-fixture.js';

interface Run { code: number; stdout: string; stderr: string }

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { cwd, maxBuffer: 16 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
        resolvePromise({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/** The `--json` payload: the first `{` on stdout to the end. */
function payloadOf(run: Run): Record<string, any> {
  const at = run.stdout.indexOf('{');
  if (at < 0) throw new Error(`no JSON payload on stdout (exit ${run.code}):\n${run.stdout}\n${run.stderr}`);
  return JSON.parse(run.stdout.slice(at)) as Record<string, any>;
}

const SVC_ID = 'com.example.union.svc';
const APP_ID = 'com.example.union.app';

/** The `where` prefix a finding a PACKAGE declared carries (`package '<id>' — `). */
const PER_PACKAGE = /^package '[^']+' — /;

/**
 * The definitions both shapes share, as module source. The service package
 * owns `unr_note`; the app package owns `unr_ticket` and the app. The zh-CN
 * bundle for `unr_note` omits its `pluralLabel`: that is the ONE missing
 * translation the coverage cases look for, and the fixture is otherwise clean
 * under `os lint --strict`, so the exit code isolates it.
 */
const PIECES = `
import { defineStack, composeStacks } from '@objectstack/spec';
const I18N = { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'], fallbackLocale: 'en' };
const engines = { protocol: '^19' };
const svcManifest = { id: '${SVC_ID}', name: 'Union Service', namespace: 'unr', version: '1.0.0', type: 'module', engines };
const appManifest = { id: '${APP_ID}', name: 'Union App', namespace: 'unr', version: '1.0.0', type: 'app', engines };
const ticket = { name: 'unr_ticket', label: 'Ticket', pluralLabel: 'Tickets', sharingModel: 'private',
  fields: { title: { name: 'title', type: 'text', label: 'Title', required: true } },
  listViews: { all: { type: 'grid', columns: ['title'] } } };
const note = { name: 'unr_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'private',
  fields: { name: { name: 'name', type: 'text', label: 'Name', required: true } },
  listViews: { all: { type: 'grid', columns: ['name'] } } };
// [#35143] The app opens both objects, each on a list it declares, so the
// app-shell advisories stay silent and the fixture stays clean. The note is
// the service package's, so its entry says the object comes from elsewhere.
const app = { name: 'unr_app', label: 'Union', navigation: [
  { id: 'nav_tickets', type: 'object', objectName: 'unr_ticket', label: 'Tickets' },
  { id: 'nav_notes', type: 'object', objectName: 'unr_note', requiresObject: 'unr_note', label: 'Notes' },
] };
const ticketZh = { 'zh-CN': { objects: { unr_ticket: { label: '工单', pluralLabel: '工单', fields: { title: { label: '标题' } } } },
  apps: { unr_app: { label: '联合', navigation: { nav_tickets: { label: '工单' }, nav_notes: { label: '笔记' } } } },
  packages: { '${APP_ID}': { name: '联合应用' } } } };
const noteZh = { 'zh-CN': { objects: { unr_note: { label: '笔记', fields: { name: { label: '名称' } } } },
  packages: { '${SVC_ID}': { name: '联合服务' } } } };
const api = { name: 'unr_notes_api', path: '/unr/notes', method: 'GET', type: 'object_operation',
  objectParams: { object: 'unr_note', operation: 'find', zzzUnionProbeKey: 1 } };
`;

const CONFIGS: Record<string, string> = {
  // #22189: the service package requires a capability with no open-edition
  // provider; the app package requires one whose provider is installable but
  // absent, which is the hierarchy-security advisory.
  capTwo: `${PIECES}
const svc = defineStack({ manifest: svcManifest, objects: [note], requires: ['ai'] } as any);
const appStack = defineStack({ manifest: appManifest, objects: [ticket], apps: [app], requires: ['hierarchy-security'] } as any);
export default composeStacks([svc, appStack], { manifest: 'preserve' });
`,
  capOne: `${PIECES}
export default defineStack({ manifest: appManifest, objects: [ticket, note], apps: [app], requires: ['ai', 'hierarchy-security'] } as any);
`,
  // #22238: one translation missing, in the service package.
  i18nTwo: `${PIECES}
const svc = defineStack({ manifest: svcManifest, objects: [note], i18n: I18N, translations: [noteZh] } as any);
const appStack = defineStack({ manifest: appManifest, objects: [ticket], apps: [app], i18n: I18N, translations: [ticketZh] } as any);
export default composeStacks([svc, appStack], { manifest: 'preserve' });
`,
  i18nOne: `${PIECES}
export default defineStack({ manifest: appManifest, objects: [ticket, note], apps: [app], i18n: I18N, translations: [ticketZh, noteZh] } as any);
`,
  // An undeclared authoring key. \`strict: false\` keeps it past the producer's
  // parse, so the doors' own pre-parse walk is the only carrier into \`--json\`.
  // It sits one level down, in an API endpoint's \`objectParams\` (a strip-mode
  // shape the walk still visits): every collection root is closed, so a
  // top-level key is refused by the artifact load rather than warned about. It
  // was a connector's \`retryConfig\` until the authored connector entry closed
  // its nested shapes too, after which the load refuses that key instead.
  keyTwo: `${PIECES}
const svc = defineStack({ manifest: svcManifest, objects: [note], apis: [api] } as any, { strict: false });
const appStack = defineStack({ manifest: appManifest, objects: [ticket], apps: [app] } as any);
export default composeStacks([svc, appStack], { manifest: 'preserve' });
`,
};

const dirs: Record<string, string> = {};
let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-package-union-readers-'));
  for (const [name, source] of Object.entries(CONFIGS)) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'objectstack.config.ts'), source);
    linkSpec(dir);
    dirs[name] = dir;
  }
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

/** Run `jobs` with at most two CLI children alive at once. */
async function runAll(jobs: ReadonlyArray<readonly [string, string, string[]]>): Promise<Record<string, Run>> {
  const out: Record<string, Run> = {};
  const queue = [...jobs];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [key, dir, args] = job;
      out[key] = await runCli(args, dirs[dir]);
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}

describe('#22189 — the capability preflight reads each package body, naming the package', () => {
  let r: Record<string, Run> = {};
  beforeAll(async () => {
    r = await runAll([
      ['buildTwo', 'capTwo', ['build']],
      ['validateTwoJson', 'capTwo', ['validate', '--json']],
      ['validateOneJson', 'capOne', ['validate', '--json']],
    ]);
  }, 300_000);

  it('two packages: `os build` refuses, naming the declaring package', () => {
    const run = r.buildTwo;
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(1);
    expect(run.stdout).toContain('Capability provider check failed (1 issue)');
    expect(run.stdout).toContain(`package '${SVC_ID}' — Capability "ai"`);
  });

  it('two packages, --json: the fatal token and the advisory each name their own package', () => {
    const run = r.validateTwoJson;
    expect(run.code, run.stderr).toBe(1);
    const payload = payloadOf(run);
    expect(payload.errors.map((e: { token: string }) => e.token)).toEqual(['ai']);
    expect(payload.errors[0].message.startsWith(`package '${SVC_ID}' — `)).toBe(true);
    // The hierarchy-security advisory came back with the same reader.
    const advisory = (payload.warnings as Array<{ token?: string; message?: string }>)
      .filter((w) => w.token === 'hierarchy-security');
    expect(advisory).toHaveLength(1);
    expect(advisory[0].message!.startsWith(`package '${APP_ID}' — `)).toBe(true);
  });

  it('control, one package: the same tokens refuse and advise, unattributed', () => {
    const json = r.validateOneJson;
    expect(json.code, json.stderr).toBe(1);
    const payload = payloadOf(json);
    expect(payload.errors.map((e: { token: string }) => e.token)).toEqual(['ai']);
    expect(payload.errors[0].message).not.toMatch(PER_PACKAGE);
    const advisory = (payload.warnings as Array<{ token?: string; message?: string }>)
      .filter((w) => w.token === 'hierarchy-security');
    expect(advisory).toHaveLength(1);
    expect(advisory[0].message).not.toMatch(PER_PACKAGE);
  });
});

describe('#22238 — translation coverage and extraction read the package union', () => {
  let r: Record<string, Run> = {};
  beforeAll(async () => {
    r = await runAll([
      // `--i18n-strict`: the zh-CN gap is a non-source-locale gap, which
      // default `os lint` summarizes in `untranslated` instead of listing;
      // the flag lists it as an issue, which is what this pin reads.
      ['lintTwo', 'i18nTwo', ['lint', '--strict', '--i18n-strict', '--json']],
      ['lintOne', 'i18nOne', ['lint', '--strict', '--i18n-strict', '--json']],
      ['checkTwo', 'i18nTwo', ['i18n', 'check', '--json']],
      ['checkOne', 'i18nOne', ['i18n', 'check', '--json']],
      ['extractTwo', 'i18nTwo', ['i18n', 'extract', '--json']],
    ]);
  }, 300_000);

  const MISSING = { rule: 'i18n/missing-object', path: 'translations.zh-CN.objects.unr_note.pluralLabel' };
  const UNKNOWN_PACKAGE_KEY = {
    rule: 'translation-package-key-unknown',
    path: `translations[1]["zh-CN"].packages["${SVC_ID}"]`,
  };

  it('`os lint --strict --i18n-strict` fails on the missing translation in both shapes', () => {
    for (const key of ['lintTwo', 'lintOne']) {
      const run = r[key];
      expect(run.code, `${key}\n${run.stdout}\n${run.stderr}`).toBe(1);
      const issues = payloadOf(run).issues as Array<{ rule: string; path: string; severity: string }>;
      // The one-package control folds the service package into the app, so its
      // zh-CN `packages.<svc id>` row names no package of that stack and is
      // reported as `translation-package-key-unknown` (#37993). The two-package
      // shape declares that id in `packages[]`, so the row resolves there.
      const expected = key === 'lintOne' ? [UNKNOWN_PACKAGE_KEY, MISSING] : [MISSING];
      expect(issues.map(({ rule, path }) => ({ rule, path })), key).toEqual(expected);
    }
  });

  it('`os i18n check` expects the same keys and reports the same gap in both shapes', () => {
    const two = payloadOf(r.checkTwo);
    const one = payloadOf(r.checkOne);
    expect(r.checkTwo.code).toBe(r.checkOne.code);
    expect(two.totals.expectedKeys).toBeGreaterThan(0);
    // Every key but one is the same in both shapes: two packages carry two
    // names (`packages.MANIFEST_ID.name`, #35513) where one package carries one.
    expect(two.totals).toEqual({ ...one.totals, expectedKeys: one.totals.expectedKeys + 1 });
    const gaps = (report: Record<string, any>) =>
      (report.issues as Array<{ locale: string; key: string }>).map(({ locale, key }) => `${locale} ${key}`);
    expect(gaps(two)).toEqual(['zh-CN objects.unr_note.pluralLabel']);
    expect(gaps(two)).toEqual(gaps(one));
  });

  it('`os i18n extract` extracts both packages\' objects', () => {
    const run = r.extractTwo;
    expect(run.code, run.stderr).toBe(0);
    expect(Object.keys(payloadOf(run).bundles.en).sort()).toEqual(['unr_note', 'unr_ticket']);
  });
});

describe('#22238 — the undeclared-authoring-key walk reads the package union', () => {
  let r: Record<string, Run> = {};
  beforeAll(async () => {
    r = await runAll([
      ['validateTwo', 'keyTwo', ['validate', '--json']],
    ]);
  }, 300_000);

  const named = (run: Run) =>
    (payloadOf(run).warnings as unknown[]).filter((w) => typeof w === 'string' && w.includes('zzzUnionProbeKey'));

  it('`os validate --json` carries the finding in `warnings` for a two-package app', () => {
    const run = r.validateTwo;
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(named(run)).toEqual([expect.stringContaining('apis.unr_notes_api.objectParams.zzzUnionProbeKey')]);
  });
});
