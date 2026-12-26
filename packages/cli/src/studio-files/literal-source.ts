// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A definition file read and written as plain values: `export const NAME = { … }`,
 * for an object inside `ObjectSchema.create( … )`.
 *
 * Read with the TypeScript parser and never evaluated. Only a literal is read
 * (objects, arrays, strings, numbers, booleans, `null`), so a file that computes
 * a value, calls a function or carries a comment inside the definition is told
 * apart from one that can be rewritten without losing anything. Written, only
 * the literal itself is replaced: imports, the type annotation, the export's
 * name and everything around it stay as the author has them.
 */

import ts from 'typescript';

export type Literal = null | boolean | number | string | Literal[] | { [key: string]: Literal };

/** Where in a file something that is no plain value is, for the refusal that names it. */
export class NotLiteral extends Error {
  constructor(readonly what: string, readonly line: number) {
    super(`${what} on line ${line}`);
    this.name = 'NotLiteral';
  }
}

export function parseSource(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

const lineOf = (node: ts.Node): number => {
  const source = node.getSourceFile();
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
};

/** `value as T`, `value satisfies T`, `(value)`, `value!` say nothing about the value. */
export function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) {
    current = current.expression;
  }
  return current;
}

/** The value `node` spells, or a {@link NotLiteral} naming the first part that is no plain value. */
export function literalOf(node: ts.Expression): Literal {
  const value = unwrapExpression(node);
  if (ts.isStringLiteralLike(value)) return value.text;
  if (ts.isNumericLiteral(value)) return Number(value.text);
  if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(value.operand)) {
    return -Number(value.operand.text);
  }
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (value.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(value)) return value.elements.map((element) => literalOf(element));
  if (ts.isObjectLiteralExpression(value)) {
    const out: { [key: string]: Literal } = {};
    for (const property of value.properties) {
      if (!ts.isPropertyAssignment(property)) throw new NotLiteral(`\`${excerpt(property)}\` is not a plain \`key: value\``, lineOf(property));
      const key = propertyKey(property.name);
      if (key === undefined) throw new NotLiteral(`the key \`${excerpt(property.name)}\` is computed`, lineOf(property));
      // An own key whatever its name: `out[key] = …` would set the prototype for `__proto__`.
      Object.defineProperty(out, key, { value: literalOf(property.initializer), enumerable: true, configurable: true, writable: true });
    }
    return out;
  }
  throw new NotLiteral(`\`${excerpt(value)}\` is not a plain value`, lineOf(value));
}

export function propertyKey(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  if (ts.isNumericLiteral(name)) return String(Number(name.text));
  return undefined;
}

function excerpt(node: ts.Node): string {
  const text = node.getText().replace(/\s+/g, ' ');
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/** The first comment inside `node`, as a {@link NotLiteral}: rewriting the value would drop it. */
export function commentInside(node: ts.Node): NotLiteral | undefined {
  const source = node.getSourceFile();
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source.text, undefined, node.getStart(source), node.getEnd() - node.getStart(source));
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
      return new NotLiteral('there is a comment inside the definition', source.getLineAndCharacterOfPosition(scanner.getTokenStart()).line + 1);
    }
  }
  return undefined;
}

/** The initializer of `export const NAME = …`, or of `export default …` for `default`. */
export function exportedExpression(source: ts.SourceFile, name: string): ts.Expression | undefined {
  for (const statement of source.statements) {
    if (name === 'default' && ts.isExportAssignment(statement) && !statement.isExportEquals) return statement.expression;
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration.initializer;
    }
  }
  return undefined;
}

/** Whether `import { exported as local } from 'from'` is one of the file's imports. */
export function importsName(source: ts.SourceFile, from: string, exported: string, local: string): boolean {
  return source.statements.some((statement) => ts.isImportDeclaration(statement)
    && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === from
    && statement.importClause?.namedBindings !== undefined && ts.isNamedImports(statement.importClause.namedBindings)
    && statement.importClause.namedBindings.elements.some((e) => e.name.text === local && (e.propertyName ?? e.name).text === exported));
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** A string as this repository's templates write one: single-quoted. */
export function printString(value: string): string {
  const body = JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `'${body}'`;
}

export function printKey(key: string): string {
  // `'__proto__': x` sets the prototype too; only a computed key would not. No definition has one.
  return IDENTIFIER.test(key) ? key : printString(key);
}

/** `value` as source text, two spaces a level, at `depth` levels in. */
export function printLiteral(value: Literal, depth = 0): string {
  if (typeof value === 'string') return printString(value);
  if (value === null || typeof value !== 'object') return Object.is(value, -0) ? '0' : String(value);
  const inner = '  '.repeat(depth + 1);
  const close = '  '.repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const inline = `[${value.map((v) => printLiteral(v, depth)).join(', ')}]`;
    if (value.every((v) => v === null || typeof v !== 'object') && inline.length + depth * 2 <= 90) return inline;
    return `[\n${value.map((v) => `${inner}${printLiteral(v, depth + 1)},\n`).join('')}${close}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([k, v]) => `${inner}${printKey(k)}: ${printLiteral(v, depth + 1)},\n`).join('')}${close}}`;
}

/** Same value, whatever the order of object keys. */
export function sameLiteral(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameLiteral(v, b[i]));
  }
  const left = definedKeys(a);
  const right = definedKeys(b);
  return left.length === right.length
    && left.every((k) => Object.prototype.hasOwnProperty.call(b, k)
      && sameLiteral((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const definedKeys = (value: object): string[] => Object.keys(value).filter((k) => (value as Record<string, unknown>)[k] !== undefined);
