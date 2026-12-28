/**
 * The `list-fields` namespace (`list.newField.*` and `list.editField.*`, what a list says
 * while an administrator creates or edits a field on it, objectstack#45521): its shape, and how it sits beside the packs — the
 * properties `grid-import-namespace.test.ts` holds for the import wizard.
 *
 *   1. LAZY BY CONSTRUCTION. One literal `import()` per catalogue, nothing else.
 *   2. ONE HOME. Every catalogue holds exactly those two groups; no pack holds them,
 *      and the rest of `list` is in every pack.
 *   3. THE ALL-PACKS DOOR IS COMPLETE; the package entry's `en` is the resident
 *      pack alone.
 *   4. THE LOADER refuses a language it ships nothing for, and memoises.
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
import enNs from '../namespaces/list-fields/en.js';
import zhHansNs from '../namespaces/list-fields/zh-Hans.js';
import zhHantNs from '../namespaces/list-fields/zh-Hant.js';
import jaNs from '../namespaces/list-fields/ja.js';
import koNs from '../namespaces/list-fields/ko.js';
import deNs from '../namespaces/list-fields/de.js';
import frNs from '../namespaces/list-fields/fr.js';
import esNs from '../namespaces/list-fields/es.js';
import ptBrNs from '../namespaces/list-fields/pt-BR.js';
import ruNs from '../namespaces/list-fields/ru.js';
import arNs from '../namespaces/list-fields/ar.js';
import {
  LIST_FIELDS_LANGUAGE_CODES,
  LIST_FIELDS_NAMESPACE_GROUPS,
  LIST_FIELDS_NAMESPACE_PROBE_KEY,
  isListFieldsCatalogueLoaded,
  loadListFieldsCatalogue,
} from '../namespaces/list-fields/index.js';

/** The groups the catalogues hold. */
const GROUPS = ['list.newField', 'list.editField'];

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(HERE, '..', 'namespaces', 'list-fields', 'index.ts');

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

describe('list-fields namespace — lazy by construction', () => {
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
    expect([...LIST_FIELDS_LANGUAGE_CODES].sort()).toEqual([...BUILT_IN_LANGUAGE_CODES].sort());
  });
});

describe('list-fields namespace — in no pack', () => {
  it('declares its groups', () => {
    expect(LIST_FIELDS_NAMESPACE_GROUPS).toEqual(GROUPS);
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: the catalogue holds its groups only', (code) => {
    const catalogue = CATALOGUES[code];
    expect(Object.keys(catalogue)).toEqual(['list']);
    expect(Object.keys(catalogue.list as Tree)).toEqual(['newField', 'editField']);
    expect(typeof lookup(catalogue, LIST_FIELDS_NAMESPACE_PROBE_KEY)).toBe('string');
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: no pack holds a group; the rest of `list` stays', (code) => {
    for (const group of GROUPS) expect(lookup(PACKS[code], group)).toBeUndefined();
    expect(typeof lookup(PACKS[code], 'list.search')).toBe('string');
  });

  it("the en catalogue is populated (key parity across languages is all-locales-key-parity's)", () => {
    expect(leaves(enNs).length).toBeGreaterThan(20);
  });
});

describe('list-fields namespace — the all-packs door hands out complete languages', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: pack keys and namespace keys are both there', (code) => {
    const complete = (builtInLocales as unknown as Record<string, Tree>)[code];
    for (const group of GROUPS) expect(lookup(complete, group)).toEqual(lookup(CATALOGUES[code], group));
    expect(lookup(complete, 'list.search')).toBe(lookup(PACKS[code], 'list.search'));
  });

  it("the package entry's `en` is the resident pack alone", () => {
    expect(lookup(entryEn, LIST_FIELDS_NAMESPACE_PROBE_KEY)).toBeUndefined();
    expect(typeof lookup(entryEn, 'console.errors.somethingWentWrong')).toBe('string');
  });
});

describe('list-fields namespace — the loader', () => {
  it('refuses a code it ships no catalogue for', async () => {
    await expect(loadListFieldsCatalogue('tlh')).rejects.toThrow(/list-fields namespace ships no `tlh` catalogue/);
    expect(isListFieldsCatalogueLoaded('tlh')).toBe(false);
  });

  it('loads a catalogue once and answers the same object after', async () => {
    const first = await loadListFieldsCatalogue('fr');
    expect(lookup(first, LIST_FIELDS_NAMESPACE_PROBE_KEY)).toBe(lookup(frNs, LIST_FIELDS_NAMESPACE_PROBE_KEY));
    expect(isListFieldsCatalogueLoaded('fr')).toBe(true);
    await expect(loadListFieldsCatalogue('fr')).resolves.toBe(first);
  });
});
