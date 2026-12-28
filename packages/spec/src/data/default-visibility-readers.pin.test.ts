// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { listRepoWalkFiles } from '../../scripts/lib/repo-walk-testkit';
import { CUSTOM_SHARING_MODELS } from './field-customization';

// ─── [ADR-0168 D3.1] who reads the word of a default visibility itself ─────────
//
// `sharingModel` is one word for two answers, and `./default-visibility.ts` is
// the one place that splits it. Code that tests the word on its own goes wrong
// when a value is added, and mostly without a type error: an "own company" value
// is neither `'private'` nor `'public_read'`. So the list below is closed. A file
// that starts to compare the word, or to keep a table or a set of the values,
// fails here; it asks `defaultVisibilityOf` or `splitSharingModel` instead, or it
// joins the list with the reason its reading holds for all six values.
//
// What counts, in the source under `packages/*` (tests and comments left out):
//
//  - a value other than `private`, compared, cased, listed, keyed, or named in a
//    type. A declaration (`sharingModel: 'public_read'`) is not a reading;
//  - `'private'` compared with something called a sharing model or an OWD. The
//    word alone is also an object's access posture, so the other side decides. A
//    bucket the word was split into (`owd.effect`) is not the word. A function
//    that answers the bucket under the model's name counts: `private` there covers
//    an own-company read, and whether that is right is the reader's to say.
//
// `'private'` is seen beside the model on either side of a comparison, beside a
// variable the same file fills from the model, and in a list that is asked about
// the model (`['private'].includes(...)`). ⛔ Not seen: `'private'` as the
// only value of a `switch` or a `Set` asked about the model, a renamed
// destructuring, and a value passed to another function or file under a name
// that says nothing of the model.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', '.turbo', '.cache', '.objectstack', 'coverage', '__tests__', '__mocks__', 'test', 'tests']);
/** Tests, and the generated translation bundles: they say the values and decide nothing. */
const NOT_SOURCE = /\.(test|spec|testkit|fixture|d|generated)\.[cm]?ts$/;

const OPEN_VALUES: ReadonlySet<string> = new Set(CUSTOM_SHARING_MODELS.filter((value) => value !== 'private'));
const SAYS_AN_OPEN_VALUE = new RegExp(`\\b(${[...OPEN_VALUES].join('|')})\\b`);
const NAMES_THE_MODEL = /sharing_?model|owd/i;
/** The bucket a value was split into, and not the word. */
const NAMES_THE_BUCKET = /\.(bucket|effect)$/;

const EQUALITY: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** Does `expression` give the word: by its own text, or as a variable this file fills from the model? */
function givesTheModel(expression: ts.Expression, source: ts.SourceFile): boolean {
  const names = (text: string) => NAMES_THE_MODEL.test(text) && !NAMES_THE_BUCKET.test(text);
  if (names(expression.getText(source))) return true;
  if (!ts.isIdentifier(expression)) return false;
  let filled = false;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === expression.text && node.initializer) {
      filled ||= names(node.initializer.getText(source));
    }
    if (!filled) ts.forEachChild(node, visit);
  };
  visit(source);
  return filled;
}

/** What `list` is asked about, in `list.includes(...)` and `list.indexOf(...)`. */
function askedOf(list: ts.Node): ts.Expression | undefined {
  const access = list.parent;
  if (!ts.isPropertyAccessExpression(access) || !['includes', 'indexOf'].includes(access.name.text)) return undefined;
  return ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent.arguments[0] : undefined;
}

/** Does this literal test, list or key the word, rather than declare or say it? */
function readsTheWord(literal: ts.StringLiteralLike, source: ts.SourceFile): boolean {
  const { parent, text } = literal;
  const other = ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind)
    ? (parent.left === literal ? parent.right : parent.left)
    : undefined;
  if (text === 'private') {
    const judged = other ?? (ts.isArrayLiteralExpression(parent) ? askedOf(parent) : undefined);
    return judged !== undefined && givesTheModel(judged, source);
  }
  if (!OPEN_VALUES.has(text)) return false;
  return other !== undefined || ts.isCaseClause(parent) || ts.isArrayLiteralExpression(parent) || ts.isLiteralTypeNode(parent)
    || (ts.isPropertyAssignment(parent) && parent.name === literal);
}

/** The lines of `text` that read the word. */
function readings(name: string, text: string): number[] {
  // Most files name neither, and are not parsed.
  if (!SAYS_AN_OPEN_VALUE.test(text) && !(text.includes('private') && NAMES_THE_MODEL.test(text))) return [];
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const keyed = ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && OPEN_VALUES.has(node.name.text);
    if (keyed || (ts.isStringLiteralLike(node) && readsTheWord(node, source))) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

/** Every file that reads the word, and why its reading holds. */
const READERS: Readonly<Record<string, string>> = {
  'packages/spec/src/data/default-visibility.ts': 'the one place that splits it',
  'packages/spec/src/data/field-customization.ts': 'the values themselves',
  'packages/lint/src/validate-security-posture.ts': 'both rules are about records only their owner reads, which `private` alone says',
  'packages/lint/src/validate-synced-private-readability.ts': 'a synced object names no company, so it cannot take a company value',
  'packages/lint/src/validate-external-owner-sharing.ts': 'compares the bucket, and an external object cannot take a company value',
  'packages/lint/src/validate-rollup-source-visibility.ts': 'compares the bucket: an own-company read leaves rows out too, so it narrows like `private`',
  'packages/plugins/plugin-sharing/src/sharing-service.ts': 'compares the bucket an external member meets; own company is a separate arm',
  'packages/plugins/plugin-security/src/access-adjustment-cell-words.ts': 'one word per value; its test holds all six',
  'packages/spec/src/security/access-impact.zod.ts': "the answer's own words for what one person meets",
  'packages/spec/src/security/sharing.zod.ts': 'an older list of the baselines, read by no enforcement',
  'packages/spec/src/ai/solution-blueprint.zod.ts': 'what the builder offers, a choice and not a reading',
  'packages/spec/src/system/object-storage.zod.ts': "a stored file's access word, which is another setting",
  'packages/services/service-storage/src/record-file-access.ts': "a stored file's access word",
  'packages/services/service-storage/src/storage-routes.ts': "a stored file's access word",
  'packages/services/service-storage/src/storage-service-plugin.ts': "a stored file's access word",
};

describe('[ADR-0168 D3.1] the readers of a default visibility\'s word', () => {
  it('are the listed files, and no other', () => {
    const found: Record<string, number[]> = {};
    for (const full of listRepoWalkFiles(path.join(REPO_ROOT, 'packages'), { skipDir: (name) => SKIPPED_DIRS.has(name) })) {
      if (!/\.[cm]?ts$/.test(full) || NOT_SOURCE.test(full)) continue;
      const lines = readings(full, fs.readFileSync(full, 'utf8'));
      if (lines.length > 0) found[path.relative(REPO_ROOT, full).split(path.sep).join('/')] = lines;
    }
    const added = Object.entries(found).filter(([file]) => !(file in READERS)).map(([file, lines]) => `${file}:${lines.join(',')}`);
    expect(added, 'ask defaultVisibilityOf(object) or splitSharingModel(value) from @objectstack/spec/data instead of comparing the word').toEqual([]);
    expect(Object.keys(READERS).filter((file) => !(file in found)), 'reads the word no more: take it off the list').toEqual([]);
  }, 120_000);

  it('CONTROL: sees each way of reading it, and no declaration', () => {
    const reads = (line: string) => readings('x.ts', line).length > 0;
    for (const line of [
      "if (o.sharingModel === 'private') f();", "if ('private' === o.sharingModel) f();", "const m = o.sharingModel ?? 'private'; if (m === 'private') f();",
      "['private'].includes(o.sharingModel);", "const W = { private: 0, public_read: 1, public_read_write: 2 };", "f(owdOf(o) !== 'private');", "g(model == 'public_read');", "switch (m) { case 'company_read': }",
      "new Set(['public_read_write']);", "const W = { public_read: 1 };", "const W = { 'company_read_write': 1 };", "type M = 'private' | 'public_read';",
    ]) expect(reads(line), line).toBe(true);
    for (const line of [
      "const o = { sharingModel: 'public_read' };", "if (o.access.default === 'private') f();", "// sharingModel === 'private'", "f(\"use 'public_read'\");",
      "splitSharingModel('public_read');", "const m = o.sharingModel; if (n === 'private') f();", "['private'].includes(o.access.default); f(o.sharingModel);",
    ]) expect(reads(line), line).toBe(false);
  });
});
