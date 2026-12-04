// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Default `os lint` and translation completeness (maintainer ruling on #38456,
// record 7378033089): a project declaring all eleven platform locales and
// writing its labels in the source language alone is a normal project.
// Completeness is `os i18n check`'s report, so default `os lint` folds every
// gap in a NON-source locale into one summary — one console line, one JSON
// field (`untranslated`) outside `issues` — and lists none of them as issues.
//
// What stays an issue, pinned here on the same fixture family:
//   - a gap in the SOURCE locale (the text every other locale falls back to);
//   - everything, under `--i18n-strict`, which reports exactly as before.
//
// Run in-process (`Command.run`), so `lint.ts` is read from source and an
// ablation of it is measured without a rebuild.

import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import Lint from '../src/commands/lint';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

interface Run {
  code: number;
  stdout: string;
}

async function lint(argv: string[]): Promise<Run> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    const done = rest.find((a) => typeof a === 'function') as ((e?: Error | null) => void) | undefined;
    done?.(null);
    return true;
  }) as never);
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    chunks.push(`${args.map(String).join(' ')}\n`);
  });
  const exitCodeBefore = process.exitCode;
  process.exitCode = undefined;
  let code = 0;
  try {
    await Lint.run(argv, { root: CLI_ROOT });
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    const exit = (error as { oclif?: { exit?: unknown } }).oclif?.exit;
    if (typeof exit !== 'number') throw error;
    code = exit;
  } finally {
    spy.mockRestore();
    logSpy.mockRestore();
    process.exitCode = exitCodeBefore;
  }
  // eslint-disable-next-line no-control-regex
  return { code, stdout: chunks.join('').replace(/\u001b\[[0-9;]*m/g, '') };
}

interface Payload {
  issues: Array<{ rule: string; path: string; severity: string }>;
  untranslated: { locales: Array<{ locale: string; missing: number }>; missing: number };
  failing: number;
}

const payloadOf = (run: Run): Payload => JSON.parse(run.stdout) as Payload;
const i18nIssues = (p: Payload) => p.issues.filter((i) => i.rule.startsWith('i18n/'));

/** A lint-clean stack, source labels only, declaring every platform locale. */
function stack(opts: { zhHansPluralOnly?: boolean } = {}): string {
  // A bundle authoring a key the source never wrote inline makes that key
  // expected in EVERY locale, the source locale included — the one shape
  // that yields a source-locale gap.
  const translations = opts.zhHansPluralOnly
    ? `translations: [{ 'zh-Hans': { objects: { lus_note: { pluralLabel: '笔记' } } } }],`
    : '';
  return `
export default {
  manifest: { id: 'com.example.lus', name: 'lus', version: '1.0.0', type: 'app', namespace: 'lus', engines: { protocol: '>=1' } },
  i18n: { defaultLocale: 'en', supportedLocales: ${JSON.stringify(PLATFORM_LOCALE_TAGS)} },
  ${translations}
  objects: [
    {
      name: 'lus_note',
      label: 'Note',
      sharingModel: 'private',
      fields: { title: { type: 'text', label: 'Title' } },
      listViews: { all: { label: 'All', columns: ['title'] } },
    },
  ],
};
`;
}

// Fixtures are written, and one lint run is paid, at MODULE LOAD: the first
// in-process run pays the config bundler's and the rule registry's cold load
// (≈6 s measured), which belongs to no clocked case (the clocked-window rule,
// `scripts/check-test-source-alias.mjs`).
const root = mkdtempSync(join(tmpdir(), 'os-lint-untranslated-'));
const configs: Record<string, string> = {};
for (const [name, source] of [
  ['sourceOnly', stack()],
  ['sourceGap', stack({ zhHansPluralOnly: true })],
] as const) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'objectstack.config.ts'), source);
  configs[name] = join(dir, 'objectstack.config.ts');
}
await lint([configs.sourceOnly, '--json']);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('default `os lint` summarizes non-source-locale translation gaps', () => {
  it('the fixture declares the eleven platform locales, source first', () => {
    expect(PLATFORM_LOCALE_TAGS).toHaveLength(11);
    expect(PLATFORM_LOCALE_TAGS).toContain('en');
  });

  it('an 11-locale project with source-only labels gets zero i18n issues and the summary field', async () => {
    const run = await lint([configs.sourceOnly, '--json']);
    const payload = payloadOf(run);
    expect(i18nIssues(payload)).toEqual([]);
    // The gaps were really there — ten locales, none of them the source.
    expect(payload.untranslated.locales.map((r) => r.locale).sort()).toEqual(
      PLATFORM_LOCALE_TAGS.filter((t) => t !== 'en').sort(),
    );
    expect(payload.untranslated.missing).toBeGreaterThan(0);
    expect(payload.untranslated.missing).toBe(
      payload.untranslated.locales.reduce((n, r) => n + r.missing, 0),
    );
  });

  it('prints the one summary line on the console face', async () => {
    const run = await lint([configs.sourceOnly]);
    const lines = run.stdout.split('\n').filter((l) => l.includes('untranslated keys'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('10 locales have untranslated keys');
    expect(lines[0]).toContain('os i18n check');
    expect(run.stdout).not.toContain('i18n/missing-');
  });

  it('keeps a source-locale gap as an issue', async () => {
    const payload = payloadOf(await lint([configs.sourceGap, '--json']));
    expect(i18nIssues(payload).map(({ rule, path, severity }) => ({ rule, path, severity }))).toEqual([
      { rule: 'i18n/missing-object', path: 'translations.en.objects.lus_note.pluralLabel', severity: 'error' },
    ]);
    expect(payload.untranslated.locales.map((r) => r.locale)).not.toContain('en');
  });

  it('`--i18n-strict` lists every gap as an error issue and summarizes nothing', async () => {
    const payload = payloadOf(await lint([configs.sourceOnly, '--json', '--i18n-strict']));
    const issues = i18nIssues(payload);
    expect(new Set(issues.map((i) => i.path.split('.')[1]))).toEqual(
      new Set(PLATFORM_LOCALE_TAGS.filter((t) => t !== 'en')),
    );
    expect(issues.every((i) => i.severity === 'error')).toBe(true);
    expect(payload.failing).toBeGreaterThanOrEqual(issues.length);
    expect(payload.untranslated).toEqual({ locales: [], missing: 0 });
  });
});
