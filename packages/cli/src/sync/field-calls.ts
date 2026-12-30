// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6] A field written as people write one: `Field.text({ … })`.
 *
 * The source writer puts a new value down as a literal. In an object's file the
 * fields are `Field.*` calls, so a field that came from an environment is said
 * with the helper of its type, when that builds exactly this field.
 */

import type TS from 'typescript';
import { spellValue } from '../utils/authored-source-codemod.js';
import { sameValue } from './documents.js';
import type { SourceReader } from './source-file.js';

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The `Field.*` call that builds a field, or nothing when no call builds it as it is. */
export function fieldCall({ Field }: SourceReader, field: unknown, indent: string, quote = "'"): string | undefined {
  if (!isRecord(field) || typeof field.type !== 'string') return undefined;
  const { type, ...config } = field;
  const helper = String(type).replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
  const build = Object.prototype.hasOwnProperty.call(Field, helper) ? Field[helper] : undefined;
  if (typeof build !== 'function') return undefined;
  const { reference, ...rest } = config;
  // `Field.lookup('ticket', { … })` names its object first, `Field.user({ … })` names it itself; most helpers take the settings alone.
  for (const args of [...(typeof reference === 'string' ? [[reference, rest], [rest]] : []), [config]]) {
    try {
      const built = (build as (...args: unknown[]) => unknown)(...structuredClone(args));
      if (sameValue(JSON.parse(JSON.stringify(built)), field)) return `Field.${helper}(${args.map((arg) => spellValue(arg, indent, quote)).join(', ')})`;
    } catch {
      // This helper does not take these arguments.
    }
  }
  return undefined;
}

/**
 * An object's file with the fields that `after` writes as literals, and
 * `before` did not, written as `Field.*` calls. `fields` is what `after` says.
 * A file that writes its fields another way keeps its own way.
 */
export function withFieldCalls(reader: SourceReader, before: string, after: string, fields: Record<string, unknown>): string {
  const { ts } = reader;
  const was = fieldsOf(ts, before);
  const is = fieldsOf(ts, after);
  if (!is.imported || (was.fields.size > 0 && ![...was.fields.values()].some(ts.isCallExpression))) return after;
  let text = after;
  for (const [name, node] of [...is.fields].reverse()) {
    const old = was.fields.get(name);
    if (!ts.isObjectLiteralExpression(node) || (old && ts.isObjectLiteralExpression(old))) continue;
    const start = node.getStart(is.sf);
    const type = node.properties.find((p): p is TS.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(is.sf).replace(/['"]/g, '') === 'type')?.initializer.getText(is.sf);
    const call = fieldCall(reader, fields[name], /^[ \t]*/.exec(after.slice(after.lastIndexOf('\n', start - 1) + 1))![0], type?.startsWith('"') ? '"' : "'");
    if (call) text = `${text.slice(0, start)}${call}${text.slice(node.end)}`;
  }
  return text;
}

/** The fields an object's file writes, by name, and whether it imports `Field`. */
function fieldsOf(ts: typeof TS, text: string): { sf: TS.SourceFile; imported: boolean; fields: Map<string, TS.Expression> } {
  const sf = ts.createSourceFile('object.ts', text, ts.ScriptTarget.Latest, true);
  const fields = new Map<string, TS.Expression>();
  let imported = false;
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)) {
      imported ||= s.importClause.namedBindings.elements.some((el) => el.name.text === 'Field' && !el.propertyName);
    }
    if (!ts.isVariableStatement(s)) continue;
    const made = s.declarationList.declarations[0]?.initializer;
    const literal = made && ts.isCallExpression(made) ? made.arguments[0] : made;
    if (!literal || !ts.isObjectLiteralExpression(literal)) continue;
    const map = literal.properties.find((p): p is TS.PropertyAssignment => ts.isPropertyAssignment(p) && nameOf(ts, p) === 'fields')?.initializer;
    if (!map || !ts.isObjectLiteralExpression(map)) continue;
    for (const p of map.properties) if (ts.isPropertyAssignment(p) && nameOf(ts, p) !== undefined) fields.set(nameOf(ts, p)!, p.initializer);
  }
  return { sf, imported, fields };
}

const nameOf = (ts: typeof TS, p: TS.PropertyAssignment): string | undefined =>
  (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) || ts.isNumericLiteral(p.name) ? p.name.text : undefined);
