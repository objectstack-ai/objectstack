// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] Which console files say a default visibility's stored value.
 *
 * `sharingModel` is one word for two answers, who reads and who changes. A
 * screen that tests the word, or keeps a table of the values, goes wrong when a
 * value is added, and mostly without a type error. So the list is closed: a new
 * file asks `defaultVisibilityChoices.ts` or `@objectstack/spec/data`, or it
 * joins the list with the reason its reading holds for all six values. The list
 * for `packages/` is `packages/spec/src/data/default-visibility-readers.pin.test.ts`.
 *
 * What counts, tests and comments left out: a value other than `private` as a
 * string or a key, and `'private'` compared with something called a sharing
 * model or an OWD. The translation catalogues are left out too: they hold the
 * words of a value and decide nothing.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CUSTOM_SHARING_MODELS } from '@objectstack/spec/data';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const UI_PACKAGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OPEN_VALUES: ReadonlySet<string> = new Set(CUSTOM_SHARING_MODELS.filter((value) => value !== 'private'));
const SAYS_ONE = new RegExp(`\\b(${[...OPEN_VALUES].join('|')})\\b`);
const NAMES_THE_MODEL = /sharing_?model|owd/i;
const EQUALITY: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** The lines of `text` that say a value. */
function readings(text: string): number[] {
  if (!SAYS_ONE.test(text) && !(text.includes('private') && NAMES_THE_MODEL.test(text))) return [];
  const source = ts.createSourceFile('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const said = ts.isStringLiteralLike(node) || (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name))
      ? (ts.isStringLiteralLike(node) ? node.text : (node.name as ts.Identifier).text)
      : undefined;
    const judged = said === 'private' && ts.isBinaryExpression(node.parent) && EQUALITY.has(node.parent.operatorToken.kind)
      && NAMES_THE_MODEL.test(node.parent.getText(source));
    if ((said !== undefined && OPEN_VALUES.has(said)) || judged) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return ['__tests__', '__mocks__', 'test', 'node_modules', 'namespaces', 'locales'].includes(entry) ? [] : sources(full);
    return /\.tsx?$/.test(entry) && !/\.(test|stories|d)\.tsx?$/.test(entry) ? [full] : [];
  });
}

/** Every file that says a value, and why its reading holds. */
const READERS: Readonly<Record<string, string>> = {
  'app-shell/src/views/setup/accessOverview/ExplainAccessDialog.tsx': 'the words for what one person meets, after own company has been answered',
  'app-shell/src/views/studio-design/owd-sharing.ts': 'one word and one sentence per value, typed over all of them',
  'app-shell/src/views/sync-wizard/SyncWizard.tsx': 'a synced object names no company, so it cannot take a company value',
};

describe("[ADR-0168 D3.1] the console files that say a default visibility's value", () => {
  it('are the listed files, and no other', () => {
    const found: Record<string, number[]> = {};
    for (const pkg of readdirSync(UI_PACKAGES)) {
      const src = path.join(UI_PACKAGES, pkg, 'src');
      if (!statSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const file of sources(src)) {
        const lines = readings(readFileSync(file, 'utf8'));
        if (lines.length > 0) found[path.relative(UI_PACKAGES, file).split(path.sep).join('/')] = lines;
      }
    }
    const added = Object.entries(found).filter(([file]) => !(file in READERS)).map(([file, lines]) => `${file}:${lines.join(',')}`);
    expect(added, 'ask defaultVisibilityChoices.ts, or defaultVisibilityReach from @objectstack/spec/data').toEqual([]);
    expect(Object.keys(READERS).filter((file) => !(file in found)), 'says no value any more: take it off the list').toEqual([]);
  }, 120_000);

  it('CONTROL: sees each way of saying it, and no comment', () => {
    for (const line of [
      "if (o.sharingModel === 'private') f();", "if ('private' !== owd) f();", "g(m === 'public_read');", "const W = { company_read: 1 };",
      "const O = ['public_read_write'];", "useState('public_read');",
    ]) expect(readings(line), line).toHaveLength(1);
    for (const line of ["// 'public_read'", "if (o.access === 'private') f();", "const o = { sharingModel: 'private' };"]) {
      expect(readings(line), line).toEqual([]);
    }
  });
});
