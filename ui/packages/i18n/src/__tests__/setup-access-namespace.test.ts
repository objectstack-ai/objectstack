/**
 * The `setup-access` namespace: its shape, and how it sits beside the packs —
 * the properties `settings-pages-namespace.test.ts` holds for `settings-pages`.
 *
 *   1. LAZY BY CONSTRUCTION. `namespaces/setup-access/index.ts` reaches its
 *      catalogues through one literal `import()` each and nothing else.
 *   2. ITS OWN GROUP. Every catalogue holds exactly `setupAccess`, and no pack
 *      holds it.
 *   3. THE ALL-PACKS DOOR IS COMPLETE, so every parity suite walks these keys.
 *   4. ONE WAY TO COUNT. A counted key is an i18next family, never a
 *      `{n|one|other}` pair or a single-brace hole.
 *   5. THE LOADER refuses a language it ships nothing for and memoises a load.
 *
 * What a page shows while the namespace loads is app-shell's
 * `setupAccessLanguages.test.tsx`'s.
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
import enNs from '../namespaces/setup-access/en.js';
import zhHansNs from '../namespaces/setup-access/zh-Hans.js';
import zhHantNs from '../namespaces/setup-access/zh-Hant.js';
import jaNs from '../namespaces/setup-access/ja.js';
import koNs from '../namespaces/setup-access/ko.js';
import deNs from '../namespaces/setup-access/de.js';
import frNs from '../namespaces/setup-access/fr.js';
import esNs from '../namespaces/setup-access/es.js';
import ptBrNs from '../namespaces/setup-access/pt-BR.js';
import ruNs from '../namespaces/setup-access/ru.js';
import arNs from '../namespaces/setup-access/ar.js';
import {
  SETUP_ACCESS_LANGUAGE_CODES,
  SETUP_ACCESS_NAMESPACE_GROUPS,
  SETUP_ACCESS_NAMESPACE_PROBE_KEY,
  isSetupAccessCatalogueLoaded,
  loadSetupAccessCatalogue,
} from '../namespaces/setup-access/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(HERE, '..', 'namespaces', 'setup-access', 'index.ts');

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

describe('setup-access namespace — lazy by construction', () => {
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
    expect([...SETUP_ACCESS_LANGUAGE_CODES].sort()).toEqual([...BUILT_IN_LANGUAGE_CODES].sort());
  });
});

describe('setup-access namespace — its own group', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: the catalogue holds its group only', (code) => {
    const catalogue = CATALOGUES[code];
    expect(Object.keys(catalogue).sort()).toEqual([...SETUP_ACCESS_NAMESPACE_GROUPS].sort());
    expect(typeof lookup(catalogue, SETUP_ACCESS_NAMESPACE_PROBE_KEY)).toBe('string');
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: no pack holds the group', (code) => {
    for (const group of SETUP_ACCESS_NAMESPACE_GROUPS) expect(lookup(PACKS[code], group), group).toBeUndefined();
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

describe('setup-access namespace — the all-packs door hands out complete languages', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: pack keys and namespace keys are both there', (code) => {
    const complete = (builtInLocales as unknown as Record<string, Tree>)[code];
    for (const group of SETUP_ACCESS_NAMESPACE_GROUPS) {
      expect(lookup(complete, group), group).toEqual(lookup(CATALOGUES[code], group));
    }
    expect(lookup(complete, 'console.errors.tryAgain')).toBe(lookup(PACKS[code], 'console.errors.tryAgain'));
  });

  it("the package entry's `en` is the resident pack alone", () => {
    expect(lookup(entryEn, SETUP_ACCESS_NAMESPACE_PROBE_KEY)).toBeUndefined();
    expect(typeof lookup(entryEn, 'console.errors.somethingWentWrong')).toBe('string');
  });
});

describe('setup-access namespace — the loader', () => {
  it('refuses a code it ships no catalogue for', async () => {
    await expect(loadSetupAccessCatalogue('tlh')).rejects.toThrow(/setup-access namespace ships no `tlh` catalogue/);
    expect(isSetupAccessCatalogueLoaded('tlh')).toBe(false);
  });

  it('loads a catalogue once and answers the same object after', async () => {
    const first = await loadSetupAccessCatalogue('fr');
    expect(lookup(first, SETUP_ACCESS_NAMESPACE_PROBE_KEY)).toBe(lookup(frNs, SETUP_ACCESS_NAMESPACE_PROBE_KEY));
    expect(isSetupAccessCatalogueLoaded('fr')).toBe(true);
    await expect(loadSetupAccessCatalogue('fr')).resolves.toBe(first);
  });
});
