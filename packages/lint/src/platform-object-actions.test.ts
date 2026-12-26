// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Holds PLATFORM_OBJECT_ACTIONS and PLATFORM_OBJECT_LIST_VIEWS equal to what the
// platform packages declare.
//
// It reads the `actions` and the `listViews` of every `ObjectSchema.create({ … })`
// in the platform packages' `*.object.ts` files, as TypeScript syntax and never
// by importing one of them. A shape it cannot read is a failure and never a
// shorter answer: a declared name it missed would make the row-table rule warn
// about a correct action, and the navigation rule refuse a correct view.
//
// If this fails: you added, renamed or removed an action or a list view of a
// platform object. Bring ./platform-object-actions.ts or
// ./platform-object-list-views.ts in line with it.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORM_OBJECTS_BY_PACKAGE } from '@objectstack/spec/system';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { PLATFORM_OBJECT_ACTIONS, platformObjectActions } from './platform-object-actions.js';
import { PLATFORM_OBJECT_LIST_VIEWS, platformObjectListViews } from './platform-object-list-views.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');

/**
 * The trees that hold the platform's packages, each on this package's declared
 * cross-package test inputs, so CI runs this file when an object under one
 * changes. A platform object declared outside them fails the first case below.
 */
const PLATFORM_ROOTS = [
  resolve(HERE, '../../cloud-connection'),
  resolve(HERE, '../../metadata-core'),
  resolve(HERE, '../../platform-objects'),
  resolve(HERE, '../../plugins'),
  resolve(HERE, '../../services'),
];

/**
 * Where an object file may keep an action it builds with a function. The
 * declared cross-package test inputs of this package carry the same glob, so CI
 * runs this file when such a module changes; a module anywhere else fails below.
 */
const ACTION_BUILDER_FILE = /^packages\/platform-objects\/src\/identity\/[a-z-]+-action\.ts$/;

/** Every platform object of this repository, as the contract package lists them. */
const PLATFORM_OBJECTS = Object.values(PLATFORM_OBJECTS_BY_PACKAGE).flat();

function objectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) objectFiles(full, out);
    else if (entry.name.endsWith('.object.ts')) out.push(full);
  }
  return out;
}

const parse = (file: string, source = readFileSync(file, 'utf8')): ts.SourceFile =>
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);

function unreadable(node: ts.Node, what: string): never {
  const file = node.getSourceFile();
  const { line } = file.getLineAndCharacterOfPosition(node.getStart());
  throw new Error(
    `${relative(REPO_ROOT, file.fileName)}:${line + 1}: ${what}. This test cannot tell which actions or `
      + 'list views the object declares; write it in a shape the test reads, or teach the test this one.',
  );
}

/** The plainly keyed member `key` of an object literal. A spread or a computed key could hide it, so either refuses. */
function member(literal: ts.ObjectLiteralExpression, key: string): ts.ObjectLiteralElementLike | undefined {
  let found: ts.ObjectLiteralElementLike | undefined;
  for (const property of literal.properties) {
    if (ts.isSpreadAssignment(property) || (property.name && ts.isComputedPropertyName(property.name))) {
      unreadable(property, `a spread or computed key where \`${key}\` is looked for`);
    }
    if (property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text === key) {
      found = property;
    }
  }
  return found;
}

/** The literal `name` of an object or action literal. */
function nameOf(literal: ts.ObjectLiteralExpression): string {
  const name = member(literal, 'name');
  if (name && ts.isPropertyAssignment(name) && ts.isStringLiteralLike(name.initializer)) return name.initializer.text;
  return unreadable(literal, 'no literal `name`');
}

/** The action an imported builder function (`resumeServiceAccountAction(…)`) returns. */
function builtActionName(call: ts.CallExpression): string {
  const file = call.getSourceFile();
  if (!ts.isIdentifier(call.expression)) unreadable(call, 'an action built by something other than an imported function');
  const builder = (call.expression as ts.Identifier).text;
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings) || !bindings.elements.some((e) => e.name.text === builder)) continue;
    const module = resolve(dirname(file.fileName), statement.moduleSpecifier.text.replace(/\.js$/, '.ts'));
    if (!ACTION_BUILDER_FILE.test(relative(REPO_ROOT, module)) || !existsSync(module)) {
      unreadable(call, `an action built in ${relative(REPO_ROOT, module)}, outside the files CI runs this test for`);
    }
    for (const declared of parse(module).statements) {
      if (!ts.isFunctionDeclaration(declared) || declared.name?.text !== builder) continue;
      const body = declared.body?.statements ?? [];
      const last = body[body.length - 1];
      if (last && ts.isReturnStatement(last) && last.expression && ts.isObjectLiteralExpression(last.expression)) {
        return nameOf(last.expression);
      }
    }
  }
  return unreadable(call, `an action built by \`${builder}\`, which returns no plain object literal this test can find`);
}

/** The names of the actions an object literal declares. */
function actionsOf(literal: ts.ObjectLiteralExpression): string[] {
  const actions = member(literal, 'actions');
  if (!actions) return [];
  if (!ts.isPropertyAssignment(actions) || !ts.isArrayLiteralExpression(actions.initializer)) {
    return unreadable(actions, '`actions` that is no plain array');
  }
  return actions.initializer.elements.map((element) => {
    if (ts.isObjectLiteralExpression(element)) return nameOf(element);
    if (ts.isCallExpression(element)) return builtActionName(element);
    return unreadable(element, 'an action that is neither a literal nor a builder call');
  });
}

/**
 * The keys of the `listViews` an object literal declares: a list view is served
 * as `OBJECT.KEY`. A default `list` would be served under a name of its own, and
 * no platform object declares one, so one is refused until this test reads it.
 */
function listViewsOf(literal: ts.ObjectLiteralExpression): string[] {
  const list = member(literal, 'list');
  if (list) unreadable(list, 'a default `list`');
  const listViews = member(literal, 'listViews');
  if (!listViews) return [];
  if (!ts.isPropertyAssignment(listViews) || !ts.isObjectLiteralExpression(listViews.initializer)) {
    return unreadable(listViews, '`listViews` that is no plain object');
  }
  return listViews.initializer.properties.map((view) => {
    if (ts.isPropertyAssignment(view) && (ts.isIdentifier(view.name) || ts.isStringLiteral(view.name))) return view.name.text;
    return unreadable(view, 'a list view with no literal key');
  });
}

/** Each object a file declares, with the names `namesOf` reads out of its definition. */
function declaredNames(
  file: ts.SourceFile,
  namesOf: (definition: ts.ObjectLiteralExpression) => string[],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'ObjectSchema.create') {
      const [definition] = node.arguments;
      if (!definition || !ts.isObjectLiteralExpression(definition)) unreadable(node, 'an object that is no plain literal');
      const literal = definition as ts.ObjectLiteralExpression;
      out.set(nameOf(literal), namesOf(literal));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

const PLATFORM_FILES = PLATFORM_ROOTS.flatMap((root) => objectFiles(root)).map((file) => parse(file));

/** What every platform object declares, by object name. */
const declaredByPlatform = (namesOf: (definition: ts.ObjectLiteralExpression) => string[]): Map<string, string[]> =>
  new Map(PLATFORM_FILES.flatMap((file) => [...declaredNames(file, namesOf)]));

/** The entries that declare at least one name, sorted: the shape of both lists. */
const listed = (declared: ReadonlyMap<string, readonly string[]>): Record<string, string[]> =>
  Object.fromEntries([...declared].filter(([, names]) => names.length > 0).map(([object, names]) => [object, [...names].sort()]));

describe('PLATFORM_OBJECT_ACTIONS — conformance with what the platform packages declare', () => {
  const declared = declaredByPlatform(actionsOf);

  it('reads every platform object, so an object with no entry in the list declares no action', () => {
    expect([...declared.keys()].sort()).toEqual([...PLATFORM_OBJECTS].sort());
  });

  it('lists exactly the actions each object declares', () => {
    expect(PLATFORM_OBJECT_ACTIONS).toEqual(listed(declared));
  });

  it('reads an action a function builds, not only a literal one', () => {
    expect(declared.get('sys_user')).toEqual(expect.arrayContaining(['create_user', 'resume_service_account']));
  });

  it('refuses a shape it cannot read instead of passing over it', () => {
    const read = (body: string) => declaredNames(parse(join(HERE, 'x.object.ts'), `ObjectSchema.create(${body})`), actionsOf);
    expect(read(`{ name: 'sys_a', actions: [{ name: 'go' }] }`).get('sys_a')).toEqual(['go']);
    for (const body of [
      'definition',
      `{ name: 'sys_a', ...shared }`,
      `{ name: 'sys_a', actions: SHARED }`,
      `{ name: 'sys_a', actions: [...SHARED] }`,
      `{ name: 'sys_a', actions: [{ name: GO }] }`,
      `{ name: 'sys_a', actions: [build()] }`,
    ]) {
      expect(() => read(body), body).toThrow('cannot tell which actions or list views');
    }
  });
});

describe('platformObjectActions', () => {
  it('answers with the actions, with none, or with nothing known', () => {
    expect(platformObjectActions('sys_invitation')).toContain('copy_invitation_link');
    // A platform object of this repository that declares no action.
    expect(platformObjectActions('sys_note')).toEqual([]);
    // The cloud runtime's object, another package's, and a member every object inherits.
    for (const unknown of ['sys_environment', 'hr_person', 'toString']) {
      expect(platformObjectActions(unknown), unknown).toBeUndefined();
    }
  });
});

describe('PLATFORM_OBJECT_LIST_VIEWS — conformance with what the platform packages declare', () => {
  const declared = declaredByPlatform(listViewsOf);

  it('lists exactly the list views each object declares', () => {
    // The first describe holds the objects read here to the platform's own list.
    expect(PLATFORM_OBJECT_LIST_VIEWS).toEqual(listed(declared));
  });

  it('refuses a shape it cannot read instead of passing over it', () => {
    const read = (body: string) => declaredNames(parse(join(HERE, 'x.object.ts'), `ObjectSchema.create(${body})`), listViewsOf);
    expect(read(`{ name: 'sys_a', listViews: { mine: {}, 'all': shared } }`).get('sys_a')).toEqual(['mine', 'all']);
    for (const body of [
      `{ name: 'sys_a', ...shared }`,
      `{ name: 'sys_a', list: { type: 'grid' } }`,
      `{ name: 'sys_a', listViews: SHARED }`,
      `{ name: 'sys_a', listViews: { ...SHARED } }`,
      `{ name: 'sys_a', listViews: { [MINE]: {} } }`,
      `{ name: 'sys_a', listViews: { mine } }`,
    ]) {
      expect(() => read(body), body).toThrow('cannot tell which actions or list views');
    }
  });
});

describe('platformObjectListViews', () => {
  it('answers with the list views, with none, or with nothing known', () => {
    expect(platformObjectListViews('sys_approval_request')).toContain('my_pending');
    // A platform object of this repository that declares no list view.
    expect(platformObjectListViews('sys_job')).toEqual([]);
    // The cloud runtime's object, another package's, and a member every object inherits.
    for (const unknown of ['sys_environment', 'hr_person', 'toString']) {
      expect(platformObjectListViews(unknown), unknown).toBeUndefined();
    }
  });
});
