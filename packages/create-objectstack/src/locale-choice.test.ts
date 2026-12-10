// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// The language question: only the chosen languages are generated, the first
// is the project's default, and a choice of every language leaves the project
// exactly as the template wrote it (what a script, CI or a pipe still gets).
//
// The rewrite runs on a copy of the real bundled template, and the result is
// read back the way the project's own tools read it: the config's `i18n`
// block parsed by the spec's schema, the translation bundle compiled without
// a syntax error and with every import still used.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { TranslationConfigSchema } from '@objectstack/spec/system';
import { copyDir } from './template-copy.js';
import {
  applyLocaleChoice,
  askLocales,
  findStaleLocaleReferences,
  matchLocale,
  parseLocaleList,
  readTemplateLocales,
  suggestLocale,
} from './locale-choice.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLANK = path.join(HERE, 'templates', 'blank');
const PKG_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '..', '..');
const TSX = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const INDEX_TS = path.join(PKG_ROOT, 'src', 'index.ts');

const AVAILABLE = readTemplateLocales(BLANK);
const TAGS = AVAILABLE.map((l) => l.tag);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-locale-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function scaffoldCopy(): string {
  const target = path.join(dir, 'project');
  copyDir(BLANK, target, []);
  return target;
}

function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string, rel: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else out.set(r, fs.readFileSync(p, 'utf8'));
    }
  };
  walk(root, '');
  return out;
}

/** The config's `i18n` object literal, evaluated as data. */
function readI18n(root: string): Record<string, unknown> {
  const file = path.join(root, 'objectstack.config.ts');
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  let literal: ts.ObjectLiteralExpression | undefined;
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && n.name.getText(sf) === 'i18n' && ts.isObjectLiteralExpression(n.initializer)) {
      literal = n.initializer;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  expect(literal, 'objectstack.config.ts has an i18n object literal').toBeDefined();
  return new Function(`return (${literal!.getText(sf)});`)() as Record<string, unknown>;
}

function syntaxErrors(file: string): string[] {
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return (out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

/** Imported names of the bundle that its body never uses again. */
function unusedImports(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8');
  const names = [...text.matchAll(/^import \{ (\w+) \} from '\.\/[^']+\.translation(?:\.js)?';$/gm)].map((m) => m[1]);
  const body = text.replace(/^import [^\n]*\n/gm, '');
  return names.filter((n) => !new RegExp(`\\b${n}\\b`).test(body));
}

describe('the languages a template ships', () => {
  it('are its translation files, in the order its config lists them, English first', () => {
    expect(TAGS[0]).toBe('en');
    expect(TAGS.length).toBeGreaterThan(1);
    const files = fs
      .readdirSync(path.join(BLANK, 'src', 'translations'))
      .filter((f) => f.endsWith('.translation.ts'))
      .map((f) => f.replace('.translation.ts', ''));
    expect([...TAGS].sort()).toEqual([...files].sort());
  });
});

describe('reading a language list', () => {
  it('takes tags in any case and returns the template spelling, first-seen order, no repeats', () => {
    expect(parseLocaleList('ZH-hans, en zh-Hans', AVAILABLE)).toEqual({ ok: true, locales: ['zh-Hans', 'en'] });
  });

  it('reads "all" as every language, in the template order', () => {
    expect(parseLocaleList('all', AVAILABLE)).toEqual({ ok: true, locales: TAGS });
  });

  it('refuses a tag the template does not ship, and an empty list', () => {
    expect(parseLocaleList('en,xx', AVAILABLE)).toEqual({ ok: false, unknown: ['xx'] });
    expect(parseLocaleList(' , ', AVAILABLE).ok).toBe(false);
  });
});

describe('the suggested language', () => {
  it('maps a system locale onto the shipped tag', () => {
    expect(matchLocale('zh_CN.UTF-8', TAGS)).toBe('zh-Hans');
    expect(matchLocale('zh_TW.UTF-8', TAGS)).toBe('zh-Hant');
    expect(matchLocale('zh-Hant-HK', TAGS)).toBe('zh-Hant');
    expect(matchLocale('pt_PT', TAGS)).toBe('pt-BR');
    expect(matchLocale('fr_CA.UTF-8@euro', TAGS)).toBe('fr');
    expect(matchLocale('C', TAGS)).toBeUndefined();
    expect(matchLocale('sw_KE', TAGS)).toBeUndefined();
  });

  it('reads the terminal locale before the runtime one, and falls back to English', () => {
    expect(suggestLocale(AVAILABLE, { LANG: 'ja_JP.UTF-8' }, 'de-DE')).toBe('ja');
    expect(suggestLocale(AVAILABLE, { LC_ALL: 'C', LANG: 'ko_KR' }, 'de-DE')).toBe('ko');
    expect(suggestLocale(AVAILABLE, {}, 'de-DE')).toBe('de');
    expect(suggestLocale(AVAILABLE, { LANG: 'C.UTF-8' }, 'sw-KE')).toBe('en');
  });
});

describe('generating only the chosen languages', () => {
  it('leaves the project byte-identical when every language is chosen', () => {
    const target = scaffoldCopy();
    const before = snapshot(target);
    applyLocaleChoice(target, TAGS);
    expect(snapshot(target)).toEqual(before);
  });

  it('keeps one language as the default, with English named as the labels\' source', () => {
    const target = scaffoldCopy();
    applyLocaleChoice(target, ['zh-Hans']);

    const files = fs.readdirSync(path.join(target, 'src', 'translations')).sort();
    expect(files).toEqual(['index.ts', 'zh-Hans.translation.ts']);

    const i18n = readI18n(target);
    expect(i18n).toMatchObject({ defaultLocale: 'zh-Hans', supportedLocales: ['zh-Hans'], sourceLocale: 'en' });
    expect(TranslationConfigSchema.safeParse(i18n).success).toBe(true);

    const bundle = path.join(target, 'src', 'translations', 'index.ts');
    expect(syntaxErrors(bundle)).toEqual([]);
    expect(unusedImports(bundle)).toEqual([]);
    expect(fs.readFileSync(bundle, 'utf8')).toMatch(/'zh-Hans': zhHans,/);
    expect(syntaxErrors(path.join(target, 'objectstack.config.ts'))).toEqual([]);

    const readme = fs.readFileSync(path.join(target, 'README.md'), 'utf8');
    const section = readme.slice(readme.indexOf('## Languages'), readme.indexOf('## Layout'));
    expect(section).toContain('`zh-Hans` is the default');
    expect(section).not.toMatch(/Korean|Japanese/);
  });

  it('keeps several in the chosen order, the first the default, with no source line when it is English', () => {
    const target = scaffoldCopy();
    applyLocaleChoice(target, ['en', 'ja']);

    expect(fs.readdirSync(path.join(target, 'src', 'translations')).sort()).toEqual([
      'en.translation.ts',
      'index.ts',
      'ja.translation.ts',
    ]);
    const i18n = readI18n(target);
    expect(i18n).toEqual({ defaultLocale: 'en', supportedLocales: ['en', 'ja'], fallbackLocale: 'en' });
    expect(TranslationConfigSchema.safeParse(i18n).success).toBe(true);
    const bundle = path.join(target, 'src', 'translations', 'index.ts');
    expect(syntaxErrors(bundle)).toEqual([]);
    expect(unusedImports(bundle)).toEqual([]);
  });

  it('keeps a choice in its own order, not the template\'s', () => {
    const target = scaffoldCopy();
    applyLocaleChoice(target, ['ko', 'ar', 'pt-BR']);
    const i18n = readI18n(target);
    expect(i18n).toMatchObject({ defaultLocale: 'ko', supportedLocales: ['ko', 'ar', 'pt-BR'], sourceLocale: 'en' });
    expect(TranslationConfigSchema.safeParse(i18n).success).toBe(true);
    const bundle = path.join(target, 'src', 'translations', 'index.ts');
    expect(syntaxErrors(bundle)).toEqual([]);
    expect(unusedImports(bundle)).toEqual([]);
    const readme = fs.readFileSync(path.join(target, 'README.md'), 'utf8');
    const section = readme.slice(readme.indexOf('## Languages'), readme.indexOf('## Layout'));
    // Wrapped like the rest of the README, and its example is a language the project dropped.
    expect(section.split('\n').filter((l) => !l.startsWith('pnpm ') && l.length > 80)).toEqual([]);
    expect(section).toContain('to `en.translation.ts`');
    expect(section).not.toMatch(/\(`ko`, …\)/);
  });

  it('checks its own result: a dropped language left in the bundle, or a default that did not move, is named', () => {
    const target = scaffoldCopy();
    applyLocaleChoice(target, ['zh-Hans']);
    const ja = AVAILABLE.find((l) => l.tag === 'ja')!;
    const bundle = path.join(target, 'src', 'translations', 'index.ts');
    fs.writeFileSync(bundle, fs.readFileSync(bundle, 'utf8').replace("'zh-Hans': zhHans,", "'zh-Hans': zhHans,\n  ja,"));
    const config = path.join(target, 'objectstack.config.ts');
    fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace(/sourceLocale: 'en',\n/, ''));
    const stale = findStaleLocaleReferences(target, [ja], ['zh-Hans']);
    expect(stale.some((s) => s.includes('index.ts') && s.endsWith('ja,'))).toBe(true);
    expect(stale.some((s) => s.includes('sourceLocale: (none)'))).toBe(true);
  });

  it('refuses a language the template does not ship, before touching a file', () => {
    const target = scaffoldCopy();
    const before = snapshot(target);
    expect(() => applyLocaleChoice(target, ['xx'])).toThrow(/ships no translation for: xx/);
    expect(snapshot(target)).toEqual(before);
  });
});

/**
 * Per-case budget for the cases below that spawn the real CLI (`tsx` on
 * `index.ts`): each one starts a fresh Node process, compiles the CLI source
 * and, for two of them, scaffolds a whole project to disk. Every other case in
 * this file runs in-process and keeps vitest's 5 s default.
 *
 * Measured locally (verbose reporter, three runs, shared box): the two
 * scaffolding cases took 403-589 ms, the refusal 334-475 ms, the in-process
 * cases 0-81 ms. In CI, the 4-hourly full run on `main` (run 48437174760,
 * Test Core shard 12/14) timed out the first scaffolding case at 5270 ms
 * against the 5 s default with no assertion failing: process start-up on a
 * loaded shard, not product behaviour. The refusal case pays the same spawn
 * cost, so it carries the same budget.
 *
 * Why 30 s: it is the per-case value the sibling tests that spawn this same
 * CLI with `--skip-install` already use (`scaffold-current-dir-collision` and
 * `scaffold-namespace-customization-pair`), and it still stops a hung CLI well
 * inside the shard.
 */
const CLI_SPAWN_CASE_TIMEOUT = 30_000;

describe('the --locale flag', () => {
  function run(args: string[]) {
    return spawnSync(TSX, [INDEX_TS, 'lang-app', ...args, '--skip-install', '--skip-skills'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });
  }

  it('generates the named languages, the first the default', () => {
    const r = run(['--locale', 'zh-Hans,en']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const project = path.join(dir, 'lang-app');
    expect(fs.readdirSync(path.join(project, 'src', 'translations')).sort()).toEqual([
      'en.translation.ts',
      'index.ts',
      'zh-Hans.translation.ts',
    ]);
    expect(readI18n(project)).toMatchObject({ defaultLocale: 'zh-Hans', supportedLocales: ['zh-Hans', 'en'] });
    expect(r.stdout).toMatch(/Languages:\s+zh-Hans, en, default zh-Hans/);
  }, CLI_SPAWN_CASE_TIMEOUT);

  it('refuses an unknown language with the list, and writes nothing', () => {
    const r = run(['--locale', 'klingon']);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('Unknown language for --locale: klingon');
    expect(r.stdout).toMatch(/Available: en, zh-Hans/);
    expect(fs.existsSync(path.join(dir, 'lang-app'))).toBe(false);
  }, CLI_SPAWN_CASE_TIMEOUT);

  it('without the flag, off a terminal, generates every language, as before the question existed', () => {
    const r = run([]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const project = path.join(dir, 'lang-app');
    const files = fs.readdirSync(path.join(project, 'src', 'translations')).filter((f) => f.endsWith('.translation.ts'));
    expect(files).toHaveLength(TAGS.length);
    expect(readI18n(project)).toMatchObject({ defaultLocale: 'en', supportedLocales: TAGS });
  }, CLI_SPAWN_CASE_TIMEOUT);
});

describe('the language question', () => {
  function ask(lines: string[] | 'end', suggestion = 'zh-Hans') {
    const input = new PassThrough();
    const output = new PassThrough();
    const said: string[] = [];
    const refused: string[] = [];
    const pending = askLocales(AVAILABLE, suggestion, {
      input,
      output,
      say: (l) => said.push(l),
      refuse: (l) => refused.push(l),
    });
    // Each answer is typed once its prompt is on screen, as a person would.
    const queue = lines === 'end' ? [] : [...lines];
    output.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('Languages [') && queue.length > 0) input.write(`${queue.shift()}\n`);
    });
    if (lines === 'end') input.end();
    return { pending, said, refused, input };
  }

  it('lists every language by its own name and takes the answer, first as the default', async () => {
    const { pending, said } = ask(['ko, en']);
    expect(await pending).toEqual(['ko', 'en']);
    expect(said.join('\n')).toContain('简体中文');
  });

  it('takes the suggestion on an empty answer', async () => {
    expect(await ask(['']).pending).toEqual(['zh-Hans']);
  });

  it('refuses an unknown language and asks again', async () => {
    const r = ask(['klingon', 'ja']);
    expect(await r.pending).toEqual(['ja']);
    expect(r.refused).toEqual(['Not a language this template ships: klingon']);
  });

  it('answers null, not a stack trace, when the input ends (Ctrl+D)', async () => {
    expect(await ask('end').pending).toBeNull();
  });
});
