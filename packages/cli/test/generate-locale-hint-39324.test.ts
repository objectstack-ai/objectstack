// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN — `os g` in a project that declares locales other than its source
 * locale prints ONE line after a successful write: the label was written in
 * the source locale only, run `os i18n check`, and where translations go.
 *
 * The maintainer's ruling: the blank template and the Starter ship every
 * platform locale; generators write the source language only; completeness is
 * `os i18n check`'s report. ⛔ No translation stub is written, because
 * coverage counts any string in a bundle as translated.
 *
 * Halves:
 *   1. The command, in-process (`Generate.run` in a sandbox project under this
 *      package's `node_modules`, so the config's `@objectstack/spec` import
 *      resolves to the workspace copy): one line with every platform locale
 *      declared and no translation file written; no line in a single-locale
 *      project; no line on `--dry-run`, which writes nothing.
 *   2. The reader: which declared locales count as "other" — the same readers
 *      `os i18n check` uses (`sourceLocale` outranks `defaultLocale`, and the
 *      users' `defaultLocale` is gated on a stack declaring `sourceLocale`).
 */

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import Generate from '../src/commands/generate';
import { declaredOtherLocales, generateLocaleHintLine } from '../src/utils/generate-locale-hint.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = path.resolve(HERE, '..');
const TMP_ROOT = fs.mkdtempSync(path.join(HERE, '..', 'node_modules', '.generate-locale-hint-'));
const ORIGINAL_CWD = process.cwd();

afterEach(() => {
  process.chdir(ORIGINAL_CWD);
});

afterAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

/** A project whose config declares `i18n` as given (nothing when omitted). */
function project(i18n?: Record<string, unknown>): string {
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'project-'));
  const i18nLine = i18n ? `  i18n: ${JSON.stringify(i18n)},\n` : '';
  fs.writeFileSync(
    path.join(root, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: {
    id: 'com.example.locale-hint',
    namespace: 'locale_hint',
    version: '0.1.0',
    type: 'app',
    name: 'Locale Hint',
  },
${i18nLine}});
`,
  );
  return root;
}

/** Every file under `root`, relative, sorted. */
function tree(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(root, full));
    }
  };
  walk(root);
  return out.sort();
}

/** Run `os g …` in `cwd`, in-process, and answer its stdout lines, uncoloured. */
async function generate(cwd: string, argv: string[]): Promise<string[]> {
  const lines: string[] = [];
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  });
  process.chdir(cwd);
  try {
    await Generate.run(argv, { root: CLI_ROOT });
  } finally {
    logSpy.mockRestore();
    process.chdir(ORIGINAL_CWD);
  }
  // eslint-disable-next-line no-control-regex
  return lines.join('\n').replace(/\u001b\[[0-9;]*m/g, '').split('\n');
}

const hintLines = (lines: string[]): string[] => lines.filter((l) => l.includes('i18n check'));

describe('os g: one hint when the project declares other locales', () => {
  it('every platform locale declared: one line naming the source and `os i18n check`, and no stub written', async () => {
    const root = project({ defaultLocale: 'en', supportedLocales: [...PLATFORM_LOCALE_TAGS] });
    const lines = await generate(root, ['object', 'note']);

    const hints = hintLines(lines);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('source locale (en) only');
    expect(hints[0]).toContain('zh-Hans, zh-Hant, es and 7 more');
    expect(hints[0]).toContain('`os i18n check`');
    expect(hints[0]).toContain('`translations`');

    // The scaffold and its barrel, and nothing else: no translation stub.
    expect(tree(root)).toEqual(['objectstack.config.ts', 'src/objects/index.ts', 'src/objects/note.object.ts']);
    const scaffold = fs.readFileSync(path.join(root, 'src/objects/note.object.ts'), 'utf8');
    expect(scaffold).toContain("label: 'Note'");
  }, 60_000); // the first in-process run pays the config loader's cold start

  it('a single-locale project: no line', async () => {
    const root = project({ defaultLocale: 'en', supportedLocales: ['en'] });
    const lines = await generate(root, ['object', 'note']);
    expect(fs.existsSync(path.join(root, 'src/objects/note.object.ts'))).toBe(true);
    expect(hintLines(lines)).toEqual([]);
  });

  it('a project with no i18n block: no line', async () => {
    const root = project();
    const lines = await generate(root, ['object', 'note']);
    expect(fs.existsSync(path.join(root, 'src/objects/note.object.ts'))).toBe(true);
    expect(hintLines(lines)).toEqual([]);
  });

  it('--dry-run writes nothing, so it says nothing about a written label', async () => {
    const root = project({ defaultLocale: 'en', supportedLocales: [...PLATFORM_LOCALE_TAGS] });
    const lines = await generate(root, ['object', 'note', '--dry-run']);
    expect(tree(root)).toEqual(['objectstack.config.ts']);
    expect(hintLines(lines)).toEqual([]);
  });
});

describe('which declared locales are "other than the source"', () => {
  it('supportedLocales minus defaultLocale when no sourceLocale is declared', () => {
    expect(declaredOtherLocales({ i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-Hans'] } }))
      .toEqual({ source: 'en', others: ['zh-Hans'] });
  });

  it('sourceLocale outranks defaultLocale, and the users\' defaultLocale counts as declared', () => {
    expect(declaredOtherLocales({ i18n: { sourceLocale: 'en', defaultLocale: 'zh-Hans', supportedLocales: ['en'] } }))
      .toEqual({ source: 'en', others: ['zh-Hans'] });
  });

  it('a stack whose only declared locale is the source answers nothing', () => {
    expect(declaredOtherLocales({ i18n: { defaultLocale: 'ja', supportedLocales: ['ja'] } })).toBeUndefined();
    expect(declaredOtherLocales({})).toBeUndefined();
    expect(declaredOtherLocales(undefined)).toBeUndefined();
  });

  it('names up to three locales, then counts the rest', () => {
    expect(generateLocaleHintLine({ source: 'en', others: ['de', 'fr'] })).toContain('also declares de, fr.');
  });
});
