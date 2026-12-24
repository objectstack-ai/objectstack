// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os generate types` writes an object's and a field's label as a block
 * comment. A label is free text, so none of it may end the comment: the
 * emitted file keeps its import, its three interfaces per object (the record,
 * the row and the write) and the map of the objects, whatever the labels hold.
 */

import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { generateTypesFromConfig } from './generate.js';

const typesFor = (objectLabel: string, fieldLabel: string): string =>
  generateTypesFromConfig({
    objects: [{ name: 'account', label: objectLabel, fields: { title: { type: 'text', label: fieldLabel } } }],
  });

/** The emitted file's shape: its syntax errors, its statements, the interface's members. */
function shapeOf(source: string) {
  const { diagnostics } = ts.transpileModule(source, { reportDiagnostics: true });
  const file = ts.createSourceFile('types.ts', source, ts.ScriptTarget.Latest, true);
  return {
    errors: diagnostics?.map((d) => d.messageText),
    statements: file.statements.map((s) => ts.SyntaxKind[s.kind]),
    members: file.statements.filter(ts.isInterfaceDeclaration).flatMap((i) => i.members.map((m) => m.name?.getText(file))),
  };
}

describe('a label is comment text in the generated types', () => {
  it.each([
    ['a comment end', 'before */ after'],
    ['a comment end with nothing around it', '*/'],
    ['comment ends run together', '**//*/*/'],
    ['a line break before a comment end', 'before\n*/ after'],
    ['a trailing asterisk', 'before *'],
  ])('keeps every statement and member, for a label holding %s', (_label, text) => {
    const shape = shapeOf(typesFor(text, text));
    expect(shape).toEqual(shapeOf(typesFor('Account', 'Title')));
    expect(shape.errors).toEqual([]);
    expect(shape.statements).toEqual([
      'ImportDeclaration', 'InterfaceDeclaration', 'InterfaceDeclaration', 'InterfaceDeclaration', 'ModuleDeclaration',
    ]);
    expect(shape.members.slice(0, 2)).toEqual(['id', 'title']);
  });

  it('writes an ordinary label as it is', () => {
    const source = typesFor('Account / Client *', "Owner's title");
    expect(source).toContain('/** Account / Client * record type */');
    expect(source).toContain("  /** Owner's title */");
  });
});
