// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two typos a first object file gets, named where they were made (#47350):
 * a mistyped helper (`Field.txet(…)`) and a mistyped field type
 * (`type: 'selcet'`), each met while the config module loads.
 *
 * Both are read from the authored source, starting at the call that threw
 * (`./config-load-refusal.ts` maps the stack back to it):
 *
 *  - a helper that does not exist throws the engine's `TypeError`, whose words
 *    carry the BUNDLE's spelling (`Field2.txet`): esbuild numbers an import
 *    that a second module repeats. The author's spelling is in the source.
 *  - a refused field type is a `ZodError` issue with a path and no received
 *    value; the path is followed down the call's own argument to the literal.
 *
 * ⛔ Never a guess. What the source does not spell on that path (a spread, a
 * variable, a computed key) answers `undefined`, and the caller keeps the
 * message and the location it had.
 */

import fs from 'fs';
import type TS from 'typescript';
import { findClosestMatches, formatSuggestion, levenshteinDistance, suggestFieldType } from '@objectstack/spec/shared';
import type { ConfigLoadZodLocation } from './config-load-refusal.js';

type Ts = typeof TS;

export interface SourcePosition {
  /** 1-based. */
  readonly line: number;
  /** 1-based. */
  readonly column: number;
}

/** An authored module, and the call the load's stack points at. */
interface LocatedCall {
  readonly ts: Ts;
  readonly sf: TS.SourceFile;
  readonly call: TS.CallExpression;
}

async function locatedCall(location: ConfigLoadZodLocation): Promise<LocatedCall | undefined> {
  let text: string;
  try {
    text = fs.readFileSync(location.file, 'utf8');
  } catch {
    return undefined;
  }
  const { default: ts } = await import('typescript');
  const sf = ts.createSourceFile(location.file, text, ts.ScriptTarget.Latest, true);
  if (location.line > sf.getLineStarts().length) return undefined;
  const at = sf.getLineStarts()[location.line - 1] + location.column - 1;

  // The innermost call whose CALLEE holds the position.
  let call: TS.CallExpression | undefined;
  const visit = (node: TS.Node): void => {
    if (at < node.getStart(sf) || at >= node.getEnd()) return;
    if (ts.isCallExpression(node) && at < node.expression.getEnd()) call = node;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return call ? { ts, sf, call } : undefined;
}

function positionOf(sf: TS.SourceFile, node: TS.Node): SourcePosition {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { line: line + 1, column: character + 1 };
}

function unwrap(ts: Ts, expr: TS.Expression): TS.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/**
 * The nearest of several suggestions: a word of the same letters in another
 * order (`selcet` is `select`, not `secret`), else those at the least distance.
 */
function nearest(input: string, suggestions: string[]): string[] {
  if (suggestions.length < 2) return suggestions;
  const word = input.toLowerCase();
  const letters = (value: string) => [...value.toLowerCase()].sort().join('');
  const transposed = suggestions.filter((s) => letters(s) === letters(word));
  if (transposed.length > 0) return transposed;
  const distance = (s: string) => levenshteinDistance(word, s.toLowerCase());
  const least = Math.min(...suggestions.map(distance));
  return suggestions.filter((s) => distance(s) === least);
}

// ─── A helper that does not exist ───────────────────────────────────────

const NOT_A_FUNCTION_RE = /^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*) is not a function$/;

/** The `@objectstack/spec` entry `name` is imported from in this module, with the name it has there. */
function specImportOf(ts: Ts, sf: TS.SourceFile, name: string): { entry: string; exported: string } | undefined {
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const entry = statement.moduleSpecifier.text;
    if (entry !== '@objectstack/spec' && !entry.startsWith('@objectstack/spec/')) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const found = bindings.elements.find((element) => element.name.text === name);
    if (found) return { entry, exported: (found.propertyName ?? found.name).text };
  }
  return undefined;
}

/**
 * The callable members of an `@objectstack/spec` export, or none when they
 * cannot be listed: a lazy schema (`ObjectSchema`) refuses to name its keys.
 */
async function helperNames(entry: string, exported: string): Promise<string[]> {
  try {
    const value = ((await import(entry)) as Record<string, unknown>)[exported];
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return [];
    const members = value as Record<string, unknown>;
    return Object.keys(members).filter((key) => typeof members[key] === 'function');
  } catch {
    return [];
  }
}

/** True for the engine's "`receiver.member` is not a function". */
export function isNotAFunctionError(error: unknown): error is TypeError {
  return error instanceof Error && error.name === 'TypeError' && NOT_A_FUNCTION_RE.test(error.message);
}

/**
 * The sentence for a call of a member that does not exist, in the author's
 * spelling, or `undefined` when the located call is not the one that threw.
 */
export async function missingHelperSentence(
  error: TypeError,
  location: ConfigLoadZodLocation,
): Promise<string | undefined> {
  const thrown = NOT_A_FUNCTION_RE.exec(error.message);
  const found = thrown ? await locatedCall(location) : undefined;
  if (!thrown || !found) return undefined;
  const { ts, sf, call } = found;
  const callee = unwrap(ts, call.expression);
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return undefined;
  const receiver = callee.expression.text;
  const member = callee.name.text;
  const [, bundled, bundledMember] = thrown;
  if (member !== bundledMember) return undefined;
  // esbuild's rename of a repeated name is that name and a number.
  if (bundled !== receiver && !(bundled.startsWith(receiver) && /^\d+$/.test(bundled.slice(receiver.length)))) return undefined;

  const sentence = `${receiver}.${member} is not a function.`;
  const imported = specImportOf(ts, sf, receiver);
  if (!imported) return sentence;
  const names = await helperNames(imported.entry, imported.exported);
  // A field helper is named like the type it makes, so a type's aliases
  // (`string`, `dropdown`) lead to the helper too.
  const byType = imported.exported === 'Field' ? suggestFieldType(member).filter((name) => names.includes(name)) : [];
  const suggestions = nearest(member, byType.length > 0 ? byType : findClosestMatches(member, names));
  const suggestion = formatSuggestion(suggestions.map((name) => `${receiver}.${name}`));
  return suggestion ? `${sentence} ${suggestion}` : sentence;
}

// ─── A field type that does not exist ───────────────────────────────────

interface InvalidValueIssue {
  readonly code: 'invalid_value';
  readonly path: readonly PropertyKey[];
  readonly values: readonly unknown[];
  readonly message: string;
}

/** An issue that refuses `fields.<name>.type` for not being one of the field types. */
function isFieldTypeIssue(issue: unknown): issue is InvalidValueIssue {
  const { code, path, values } = (issue ?? {}) as Partial<InvalidValueIssue>;
  return code === 'invalid_value'
    && Array.isArray(path) && path.length >= 3 && path[path.length - 1] === 'type' && path[path.length - 3] === 'fields'
    && Array.isArray(values) && values.length > 1;
}

/** The expression `path` leads to inside `expr`, through object and array literals and a field helper's own argument. */
function expressionAt(ts: Ts, expr: TS.Expression, path: readonly PropertyKey[]): TS.Expression | undefined {
  let current = unwrap(ts, expr);
  for (const key of path) {
    // `Field.text({ type: 'selcet' })`: the helper spreads its argument over its own type.
    if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)
      && ts.isIdentifier(current.expression.expression) && current.expression.expression.text === 'Field'
      && current.arguments.length === 1) {
      current = unwrap(ts, current.arguments[0]);
    }
    let next: TS.Expression | undefined;
    if (ts.isObjectLiteralExpression(current)) {
      // The last one written wins, and a spread after it could replace it.
      for (const property of current.properties) {
        if (ts.isSpreadAssignment(property) || (property.name && ts.isComputedPropertyName(property.name))) next = undefined;
        else if (ts.isPropertyAssignment(property) && !ts.isComputedPropertyName(property.name)
          && property.name.text === String(key)) next = property.initializer;
      }
    } else if (ts.isArrayLiteralExpression(current) && typeof key === 'number'
      && !current.elements.slice(0, key + 1).some((element) => ts.isSpreadElement(element))) {
      next = current.elements[key];
    }
    if (!next) return undefined;
    current = unwrap(ts, next);
  }
  return current;
}

/** The issues of a refused load, with each mistyped field type named, and where the first of them is. */
export interface NamedFieldTypes {
  readonly issues: unknown[];
  /** The position of the `type` when it is the only issue, so the refusal can point at it. */
  readonly position?: SourcePosition;
}

/**
 * `issues` with every refused field type that the source spells as a literal
 * put in words: the value, the nearest type, and the whole list after it.
 */
export async function nameMistypedFieldTypes(
  issues: readonly unknown[],
  location: ConfigLoadZodLocation,
): Promise<NamedFieldTypes> {
  const found = issues.some(isFieldTypeIssue) ? await locatedCall(location) : undefined;
  const argument = found?.call.arguments[0];
  if (!found || !argument) return { issues: [...issues] };
  const { ts, sf } = found;

  let position: SourcePosition | undefined;
  const named = issues.map((issue) => {
    if (!isFieldTypeIssue(issue)) return issue;
    const literal = expressionAt(ts, argument, issue.path);
    if (!literal || !ts.isStringLiteralLike(literal) || issue.values.includes(literal.text)) return issue;
    position = positionOf(sf, literal);
    const suggestion = formatSuggestion(nearest(literal.text, suggestFieldType(literal.text)));
    const where = issues.length > 1 ? ` (line ${position.line})` : '';
    return {
      ...issue,
      message: `Unknown field type '${literal.text}'${where}.${suggestion ? ` ${suggestion}` : ''}`
        + ` Valid types: ${issue.values.join(', ')}.`,
    };
  });
  return issues.length === 1 && position ? { issues: named, position } : { issues: named };
}
