/**
 * The `block-words` namespace: its shape, and how it sits beside the packs —
 * the properties `settings-pages-namespace.test.ts` holds for `settings-pages`.
 *
 *   1. LAZY BY CONSTRUCTION. `namespaces/block-words/index.ts` reaches its
 *      catalogues through one literal `import()` each and nothing else.
 *   2. ITS OWN GROUPS. Every catalogue holds exactly its groups, and no
 *      pack holds one.
 *   3. THE ALL-PACKS DOOR IS COMPLETE, so every parity suite walks these keys.
 *   4. ONE WAY TO COUNT. A counted key is an i18next family, never a
 *      `{n|one|other}` pair or a single-brace hole.
 *   5. THE LOADER refuses a language it ships nothing for and memoises a load.
 *
 * What each block shows while the namespace loads, and its words as drawn, are
 * the packages' own tests (`*I18n-44828.test.tsx` and the attachments panel's).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { en as entryEn } from '../index.js';
import { BUILT_IN_LANGUAGE_CODES } from '../locales/registry.js';
import { builtInLocales } from '../locales/index.js';
import enPack from '../locales/en.js';
import zhHansPack from '../locales/zh-Hans.js';
import zhHantPack from '../locales/zh-Hant.js';
import jaPack from '../locales/ja.js';
import koPack from '../locales/ko.js';
import dePack from '../locales/de.js';
import frPack from '../locales/fr.js';
import esPack from '../locales/es.js';
import ptBrPack from '../locales/pt-BR.js';
import ruPack from '../locales/ru.js';
import arPack from '../locales/ar.js';
import enNs from '../namespaces/block-words/en.js';
import zhHansNs from '../namespaces/block-words/zh-Hans.js';
import zhHantNs from '../namespaces/block-words/zh-Hant.js';
import jaNs from '../namespaces/block-words/ja.js';
import koNs from '../namespaces/block-words/ko.js';
import deNs from '../namespaces/block-words/de.js';
import frNs from '../namespaces/block-words/fr.js';
import esNs from '../namespaces/block-words/es.js';
import ptBrNs from '../namespaces/block-words/pt-BR.js';
import ruNs from '../namespaces/block-words/ru.js';
import arNs from '../namespaces/block-words/ar.js';
import {
  BLOCK_WORDS_LANGUAGE_CODES,
  BLOCK_WORDS_NAMESPACE_GROUPS,
  BLOCK_WORDS_NAMESPACE_PROBE_KEY,
  isBlockWordsCatalogueLoaded,
  loadBlockWordsCatalogue,
} from '../namespaces/block-words/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(HERE, '..', 'namespaces', 'block-words', 'index.ts');

type Tree = Record<string, unknown>;
const PACKS: Record<string, Tree> = {
  en: enPack, 'zh-Hans': zhHansPack, 'zh-Hant': zhHantPack, ja: jaPack, ko: koPack, de: dePack,
  fr: frPack, es: esPack, 'pt-BR': ptBrPack, ru: ruPack, ar: arPack,
};
const CATALOGUES: Record<string, Tree> = {
  en: enNs, 'zh-Hans': zhHansNs, 'zh-Hant': zhHantNs, ja: jaNs, ko: koNs, de: deNs,
  fr: frNs, es: esNs, 'pt-BR': ptBrNs, ru: ruNs, ar: arNs,
};

function leaves(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

function lookup(tree: unknown, path: string): unknown {
  let node: unknown = tree;
  for (const segment of path.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.prototype.hasOwnProperty.call(node, segment)) return undefined;
    node = (node as Tree)[segment];
  }
  return node;
}

describe('block-words namespace — lazy by construction', () => {
  const source = readFileSync(INDEX_PATH, 'utf8');
  const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true);
  const staticSpecifiers: string[] = [];
  const dynamicSpecifiers: string[] = [];
  const nonLiteralImports: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      staticSpecifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg)) dynamicSpecifiers.push(arg.text);
      else nonLiteralImports.push(node.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  it('imports one literal `import()` per catalogue, one catalogue per built-in language', () => {
    expect([...dynamicSpecifiers].sort()).toEqual(BUILT_IN_LANGUAGE_CODES.map((code) => `./${code}.js`).sort());
    expect(nonLiteralImports).toEqual([]);
  });

  it('statically imports no catalogue, and builds on the one pack-namespace loader', () => {
    expect(staticSpecifiers.filter((s) => /^\.\/[a-z]{2}(?:-[A-Za-z]+)?\.js$/.test(s))).toEqual([]);
    // Lit control, and the "no second loader" half: the runtime is the shared one.
    expect(staticSpecifiers).toContain('../packNamespace.js');
  });

  it('ships one catalogue per built-in language (the platform locale table)', () => {
    expect([...BLOCK_WORDS_LANGUAGE_CODES].sort()).toEqual([...BUILT_IN_LANGUAGE_CODES].sort());
  });
});

describe('block-words namespace — its own groups', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: the catalogue holds its groups only', (code) => {
    const catalogue = CATALOGUES[code];
    expect(Object.keys(catalogue).sort()).toEqual([...BLOCK_WORDS_NAMESPACE_GROUPS].sort());
    expect(typeof lookup(catalogue, BLOCK_WORDS_NAMESPACE_PROBE_KEY)).toBe('string');
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: no pack holds one of the groups', (code) => {
    for (const group of BLOCK_WORDS_NAMESPACE_GROUPS) expect(lookup(PACKS[code], group), group).toBeUndefined();
    // Lit control: the pack itself is there.
    expect(typeof lookup(PACKS[code], 'console.errors.tryAgain')).toBe('string');
  });

  // Key parity across languages, plural slots included, is `all-locales-key-parity.test.ts`'s.
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: every value is said, and spells its holes the i18next way', (code) => {
    const values = leaves(CATALOGUES[code]).map((path) => [path, lookup(CATALOGUES[code], path)] as const);
    expect(values.filter(([, value]) => typeof value !== 'string' || value.trim() === '')).toEqual([]);
    expect(values.filter(([, value]) => /(^|[^{])\{[^{]|\|/.test(String(value)))).toEqual([]);
  });
});

describe('block-words namespace — the all-packs door hands out complete languages', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: pack keys and namespace keys are both there', (code) => {
    const complete = (builtInLocales as unknown as Record<string, Tree>)[code];
    for (const group of BLOCK_WORDS_NAMESPACE_GROUPS) {
      expect(lookup(complete, group), group).toEqual(lookup(CATALOGUES[code], group));
    }
    expect(lookup(complete, 'console.errors.tryAgain')).toBe(lookup(PACKS[code], 'console.errors.tryAgain'));
  });

  it("the package entry's `en` is the resident pack alone", () => {
    expect(lookup(entryEn, BLOCK_WORDS_NAMESPACE_PROBE_KEY)).toBeUndefined();
    expect(typeof lookup(entryEn, 'console.errors.somethingWentWrong')).toBe('string');
  });
});

describe('block-words namespace — the loader', () => {
  it('refuses a code it ships no catalogue for', async () => {
    await expect(loadBlockWordsCatalogue('tlh')).rejects.toThrow(/block-words namespace ships no `tlh` catalogue/);
    expect(isBlockWordsCatalogueLoaded('tlh')).toBe(false);
  });

  it('loads a catalogue once and answers the same object after', async () => {
    const first = await loadBlockWordsCatalogue('fr');
    expect(lookup(first, BLOCK_WORDS_NAMESPACE_PROBE_KEY)).toBe(lookup(frNs, BLOCK_WORDS_NAMESPACE_PROBE_KEY));
    expect(isBlockWordsCatalogueLoaded('fr')).toBe(true);
    await expect(loadBlockWordsCatalogue('fr')).resolves.toBe(first);
  });
});
