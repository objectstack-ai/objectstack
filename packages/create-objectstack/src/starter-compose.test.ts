// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// The Starter is the Blank's shell with the platform's Starter app laid over
// it from its one source, the example package (`examples/app-starter`), plus
// the project's own test (starter-compose.ts). There is no second copy of the
// Starter app to keep in step, so these tests read what a scaffold writes: the
// example's files land as they are, under the project's names, with nothing of
// the Blank's own app left behind.

import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { copyDir } from './template-copy.js';
import {
  composeStarter,
  findStarterCollisions,
  spliceReadmeText,
  splitReadme,
  starterAppDir,
} from './starter-compose.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES = path.join(HERE, 'templates');
const PKG_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '..', '..');
// The example's `src/`, and its root (where its config sits): the walks below
// descend from `src/` only.
const EXAMPLE_SRC = path.join(REPO_ROOT, 'examples', 'app-starter', 'src');
const EXAMPLE = path.dirname(EXAMPLE_SRC);
const TSX = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const INDEX_TS = path.join(PKG_ROOT, 'src', 'index.ts');

let tmp: string | undefined;
afterEach(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

/** Every file under `dir`, as sorted relative paths. */
function files(dir: string): string[] {
  return (fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }) as string[])
    .filter((rel) => fs.statSync(path.join(dir, rel)).isFile())
    .map((rel) => rel.split(path.sep).join('/'))
    .sort();
}

function scaffold(name: string, ...args: string[]): string {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-starter-'));
  execFileSync(TSX, [INDEX_TS, name, ...args, '--skip-install', '--skip-skills'], {
    cwd: tmp,
    stdio: 'pipe',
    encoding: 'utf8',
  });
  return path.join(tmp, name);
}

describe('the Starter app has one source', () => {
  it('reads the example package from source, as the build copies it', () => {
    expect(starterAppDir(TEMPLATES)).toBe(EXAMPLE);
  });

  it('a Starter project holds every file of the example\'s src/, under the project\'s names', () => {
    const project = scaffold('field-desk', '--template', 'starter');
    const src = files(path.join(project, 'src'));
    for (const rel of files(EXAMPLE_SRC)) expect(src, rel).toContain(rel);
    // Its one app is the example's: the Blank ships none.
    expect(src.filter((f) => f.startsWith('apps/'))).toEqual(['apps/index.ts', 'apps/starter.app.ts']);
    expect(src).toContain('security/member.permission.ts');

    // Every name moved: none keeps the example's or the Blank's namespace or
    // package id, in code or in the translations.
    for (const rel of src) {
      const text = fs.readFileSync(path.join(project, 'src', rel), 'utf8');
      expect(text, rel).not.toMatch(/\b(?:biz|blank)_[a-z]/);
      expect(text, rel).not.toMatch(/com\.example\.(?:starter|blank)\b/);
    }
    const objects = fs.readFileSync(path.join(project, 'src', 'objects', 'company.object.ts'), 'utf8');
    expect(objects).toContain("name: 'field_desk_company'");
  }, 30_000);

  it('gives the member set a label in every language but the source, and the package the project\'s name', () => {
    const project = scaffold('field-desk', '--template', 'starter');
    const dir = path.join(project, 'src', 'translations');
    const tags = fs.readdirSync(dir).filter((f) => f.endsWith('.translation.ts')).map((f) => f.replace('.translation.ts', ''));
    expect(tags.length).toBeGreaterThan(1);
    for (const tag of tags.filter((t) => t !== 'en')) {
      const text = fs.readFileSync(path.join(dir, `${tag}.translation.ts`), 'utf8');
      expect(text, tag).toMatch(/^ {4}field_desk_member: \{ label: '/m);
      expect(text, tag).toMatch(/^ {4}field_desk_staff: /m);
      // The package's name is the project's own until someone translates it,
      // as in a Blank project — not the example's translated sample name.
      expect(text, tag).toContain("'com.example.field-desk': { name: 'Field Desk' }");
    }
    // Which the README says, with the two places to change (#47370).
    const config = fs.readFileSync(path.join(project, 'objectstack.config.ts'), 'utf8');
    expect(config).toMatch(/^ {4}name: 'Field Desk',$/m);
    const readme = splitReadme(fs.readFileSync(path.join(project, 'README.md'), 'utf8'));
    const naming = readme.sections.find((s) => s.heading === "The project's name")?.text;
    expect(naming).toContain('`name` under `manifest` in `objectstack.config.ts`');
    expect(naming).toContain('`name` under `packages` in each file in `src/translations/`');
  }, 30_000);

  it('with fewer languages, drops the others from the composed project too', () => {
    const project = scaffold('field-desk', '--template', 'starter', '--locale', 'zh-Hans,en');
    expect(files(path.join(project, 'src', 'translations'))).toEqual([
      'en.translation.ts',
      'index.ts',
      'zh-Hans.translation.ts',
    ]);
  }, 30_000);
});

describe('a Blank project is empty', () => {
  it('declares no app, object, view, seed or permission set', () => {
    const project = scaffold('empty-desk', '--template', 'blank');
    const src = files(path.join(project, 'src'));
    expect(src.filter((f) => !f.endsWith('index.ts') && !f.startsWith('translations/'))).toEqual([]);
    const readme = fs.readFileSync(path.join(project, 'README.md'), 'utf8');
    expect(readme).not.toMatch(/Companies|help articles/);
  }, 30_000);
});

describe('the Starter README', () => {
  it('is the Blank\'s, with the Starter\'s sections laid over it', () => {
    const blank = fs.readFileSync(path.join(TEMPLATES, 'blank', 'README.md'), 'utf8');
    const sections = fs.readFileSync(path.join(HERE, 'starter-layer', 'README.sections.md'), 'utf8');
    const out = spliceReadmeText(blank, sections);
    const headings = splitReadme(out).sections.map((s) => s.heading);
    const blankHeadings = splitReadme(blank).sections.map((s) => s.heading);
    // Every Blank section stays, in order, and the help articles' section
    // follows what the project starts with.
    expect(headings.filter((h) => blankHeadings.includes(h))).toEqual(blankHeadings);
    expect(headings.indexOf('Search the help articles')).toBe(headings.indexOf('What this project starts with') + 1);
    expect(out.startsWith('# Blank\n\nAn ObjectStack environment that starts with companies')).toBe(true);
    expect(out).not.toContain('<!--');
    // Every section the Starter's file carries is in the result, word for word.
    for (const s of splitReadme(sections.replace(/^<!--[\s\S]*?-->\n*/, '')).sections) {
      expect(out).toContain(s.text.trimEnd());
    }
  });

  it('cuts at `##` headings outside code fences only', () => {
    const parts = splitReadme('# T\n\nintro\n\n## A\n\n```bash\n## not a heading\n```\n\n## B\n\nb\n');
    expect(parts.sections.map((s) => s.heading)).toEqual(['A', 'B']);
  });
});

describe('a Starter into a directory that has its files', () => {
  it('names the colliding files, so nothing is written', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-starter-'));
    fs.mkdirSync(path.join(tmp, 'src', 'objects'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src', 'objects', 'company.object.ts'), 'mine');
    fs.writeFileSync(path.join(tmp, 'app.test.ts'), 'mine');
    expect(findStarterCollisions(TEMPLATES, tmp).sort()).toEqual(['app.test.ts', 'src/objects/company.object.ts']);
  });

  it('composes onto a copied Blank and reports what it wrote', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-starter-'));
    const written: string[] = [];
    copyDir(path.join(TEMPLATES, 'blank'), tmp, written);
    const composed = composeStarter(TEMPLATES, tmp, written);
    expect(composed).toContain('src/objects/company.object.ts');
    expect(composed).toContain('app.test.ts');
    for (const rel of composed) expect(fs.existsSync(path.join(tmp, rel)), rel).toBe(true);
  });

  it("keeps the person's own files in a directory the Starter replaces", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-starter-'));
    fs.mkdirSync(path.join(tmp, 'src', 'objects'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'src', 'translations'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src', 'objects', 'mine.object.ts'), 'mine');
    fs.writeFileSync(path.join(tmp, 'src', 'translations', 'notes.txt'), 'mine');
    expect(findStarterCollisions(TEMPLATES, tmp)).toEqual([]);
    const written: string[] = [];
    copyDir(path.join(TEMPLATES, 'blank'), tmp, written);
    composeStarter(TEMPLATES, tmp, written);
    expect(fs.readFileSync(path.join(tmp, 'src', 'objects', 'mine.object.ts'), 'utf8')).toBe('mine');
    expect(fs.readFileSync(path.join(tmp, 'src', 'translations', 'notes.txt'), 'utf8')).toBe('mine');
    expect(fs.existsSync(path.join(tmp, 'src', 'objects', 'company.object.ts'))).toBe(true);
  });

  it("leaves the person's own source byte-identical: the identity move reads only the scaffold's files", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-starter-'));
    fs.mkdirSync(path.join(tmp, 'src', 'objects'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'src', 'translations'), { recursive: true });
    const object = "export const mine = { name: 'biz_mine', biz_key: 1, packages: { 'com.example.starter': { name: 'Sample: Companies & Knowledge' } } };\n";
    const translation = "export const mine = {\n  packages: {\n    'com.example.starter': { name: 'Mine' },\n  },\n};\n";
    fs.writeFileSync(path.join(tmp, 'src', 'objects', 'mine.object.ts'), object);
    fs.writeFileSync(path.join(tmp, 'src', 'translations', 'mine.translation.ts'), translation);
    const written: string[] = [];
    copyDir(path.join(TEMPLATES, 'blank'), tmp, written);
    composeStarter(TEMPLATES, tmp, written);
    expect(fs.readFileSync(path.join(tmp, 'src', 'objects', 'mine.object.ts'), 'utf8')).toBe(object);
    expect(fs.readFileSync(path.join(tmp, 'src', 'translations', 'mine.translation.ts'), 'utf8')).toBe(translation);
    // The scaffold's own files did move onto the Blank's identity.
    expect(fs.readFileSync(path.join(tmp, 'src', 'objects', 'company.object.ts'), 'utf8')).toContain("name: 'blank_company'");
  });
});
