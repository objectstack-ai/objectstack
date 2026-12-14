// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// The blank template ships every platform language (`PLATFORM_LOCALE_TAGS`),
// as the platform's Starter app does: one translation file per language, the
// bundle that puts them together, and the same list in the config's `i18n`
// block: the app's own languages. (The Console's language menu offers every
// platform language whatever the list says; one not listed shows the app's
// content in `defaultLocale`, marked `*`.)
//
// ## Why the list is written out in the template, and read from spec here
//
// The scaffolded config spells the eleven tags out. It does not import the
// table: a project owns its language list — it trims it to the languages it
// ships (README, "Languages") — and a list that moves when the platform's
// table moves would add a language to a released app with no translations
// behind it. So the template carries a copy, and this file holds the copy
// equal to the table: a tag added to or dropped from the platform turns this
// red until the template follows, files and all.
//
// Completeness of each file is `os i18n check --strict`'s job, which a project
// runs as `i18n:check` before a release — not in its per-PR CI. This file
// holds the list, the files, the bundle's keys, and that every language
// carries the keys `zh-Hans` does.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLANK = path.join(HERE, 'templates', 'blank');
const CONFIG = path.join(BLANK, 'objectstack.config.ts');
const TRANSLATIONS = path.join(BLANK, 'src', 'translations');
const BUNDLE = path.join(TRANSLATIONS, 'index.ts');

const sourceFile = (file: string) =>
  ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/** Every node in `sf` that `match` accepts, in source order. */
function findAll<T extends ts.Node>(sf: ts.SourceFile, match: (n: ts.Node) => n is T): T[] {
  const out: T[] = [];
  const visit = (n: ts.Node) => {
    if (match(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** The property `name` of the config's `i18n: {…}` block: its string literal(s). */
function i18nValue(name: string): string[] {
  const sf = sourceFile(CONFIG);
  const blocks = findAll(
    sf,
    (n): n is ts.PropertyAssignment =>
      ts.isPropertyAssignment(n) && n.name.getText(sf) === 'i18n' && ts.isObjectLiteralExpression(n.initializer),
  );
  expect(blocks, 'the config declares one i18n block').toHaveLength(1);
  const prop = (blocks[0].initializer as ts.ObjectLiteralExpression).properties.find(
    (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === name,
  );
  expect(prop, `i18n.${name}`).toBeDefined();
  const init = prop!.initializer;
  if (ts.isStringLiteral(init)) return [init.text];
  expect(ts.isArrayLiteralExpression(init), `i18n.${name} is a literal list`).toBe(true);
  return (init as ts.ArrayLiteralExpression).elements.map((e) => {
    expect(ts.isStringLiteral(e), `i18n.${name} holds only string literals`).toBe(true);
    return (e as ts.StringLiteral).text;
  });
}

/** The keys of the object `defineTranslationBundle` is called with, in order. */
function bundleKeys(): string[] {
  const sf = sourceFile(BUNDLE);
  const calls = findAll(
    sf,
    (n): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.getText(sf) === 'defineTranslationBundle',
  );
  expect(calls).toHaveLength(1);
  const arg = calls[0].arguments[0];
  expect(ts.isObjectLiteralExpression(arg)).toBe(true);
  return (arg as ts.ObjectLiteralExpression).properties.map((p) => {
    const name = p.name!;
    return ts.isStringLiteral(name) ? name.text : name.getText(sf);
  });
}

/** Every leaf path of a parsed object literal, as `a.b.c`, sorted. */
function leafPaths(node: ts.Expression, sf: ts.SourceFile, prefix = ''): string[] {
  if (!ts.isObjectLiteralExpression(node)) return [prefix];
  return node.properties
    .filter((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p))
    .flatMap((p) => {
      const key = ts.isStringLiteral(p.name) ? p.name.text : p.name.getText(sf);
      return leafPaths(p.initializer, sf, prefix ? `${prefix}.${key}` : key);
    })
    .sort();
}

/** The leaf paths of the one exported translation in a language's file. */
function languageKeys(tag: string): string[] {
  const sf = sourceFile(path.join(TRANSLATIONS, `${tag}.translation.ts`));
  const decls = findAll(sf, (n): n is ts.VariableDeclaration => ts.isVariableDeclaration(n) && !!n.initializer);
  expect(decls, `${tag}: one exported translation`).toHaveLength(1);
  return leafPaths(decls[0].initializer!, sf);
}

describe('blank template — every platform language', () => {
  it('lists the platform locale table in `i18n.supportedLocales`, in its order', () => {
    // Vacuity guard: the table is real and holds more than the source language.
    expect(PLATFORM_LOCALE_TAGS.length).toBeGreaterThan(1);
    expect(i18nValue('supportedLocales')).toEqual([...PLATFORM_LOCALE_TAGS]);
    expect(i18nValue('defaultLocale')).toEqual(['en']);
    expect(i18nValue('fallbackLocale')).toEqual(['en']);
  });

  it('writes the list out: the config does not import the table', () => {
    const config = fs.readFileSync(CONFIG, 'utf8');
    expect(config).not.toMatch(/PLATFORM_LOCALE/);
    expect(config).not.toMatch(/from '@objectstack\/spec\/system'/);
  });

  it('has one translation file per language, and nothing else', () => {
    const files = fs.readdirSync(TRANSLATIONS).filter((f) => f !== 'index.ts').sort();
    expect(files).toEqual(PLATFORM_LOCALE_TAGS.map((tag) => `${tag}.translation.ts`).sort());
  });

  it('puts every language into the bundle the config lists, in the table\'s order', () => {
    expect(bundleKeys()).toEqual([...PLATFORM_LOCALE_TAGS]);
    expect(fs.readFileSync(CONFIG, 'utf8')).toMatch(/^ {2}translations: Object\.values\(translations\),$/m);
  });

  it('never writes zh-CN, which is only read as an alias of zh-Hans', () => {
    expect(i18nValue('supportedLocales')).not.toContain('zh-CN');
    expect(bundleKeys()).not.toContain('zh-CN');
    expect(fs.existsSync(path.join(TRANSLATIONS, 'zh-CN.translation.ts'))).toBe(false);
  });

  it('gives every translated language the same keys as zh-Hans', () => {
    const reference = languageKeys('zh-Hans');
    // Vacuity guard: the reference carries the app and the package.
    expect(reference).toEqual(expect.arrayContaining(['apps.blank_app.label', 'packages.com.example.blank.name']));
    for (const tag of PLATFORM_LOCALE_TAGS.filter((t) => t !== 'en' && t !== 'zh-Hans')) {
      expect({ tag, keys: languageKeys(tag) }).toEqual({ tag, keys: reference });
    }
  });

  it('files the package name under the template\'s id, spelled as the config spells both', () => {
    // The scaffolder moves the id and the name onto the project's
    // (`rewritePackageIdentity`), and finds the entry by these two literals.
    const config = fs.readFileSync(CONFIG, 'utf8');
    const id = /\bid:\s*'([^']+)'/.exec(config)?.[1];
    const name = /\bname:\s*'([^']+)'/.exec(config)?.[1];
    for (const tag of PLATFORM_LOCALE_TAGS.filter((t) => t !== 'en')) {
      const text = fs.readFileSync(path.join(TRANSLATIONS, `${tag}.translation.ts`), 'utf8');
      expect(text, tag).toContain(`'${id}': { name: '${name}' }`);
    }
  });

  it('offers the strict check as a package script, and keeps it out of the per-PR CI', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(BLANK, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['i18n:check']).toBe('objectstack i18n check --strict');
    const ci = fs.readFileSync(path.join(BLANK, '.github', 'workflows', 'ci.yml'), 'utf8');
    // Vacuity guard: the workflow runs package scripts at all.
    expect(ci).toMatch(/run: pnpm validate/);
    expect(ci).not.toMatch(/i18n/);
  });
});
