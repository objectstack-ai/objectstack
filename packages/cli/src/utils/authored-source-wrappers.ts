// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — the project's own forwarding wrappers, which the
 * source walk of `authored-source-codemod.ts` reads as the call they wrap.
 *
 * ## Why
 *
 * The `create-objectstack` template wires every collection through one local
 * helper — `const exportsOf = (barrel) => Object.values(barrel)`, typed or
 * not — so `views: exportsOf(views)` is, byte for byte at runtime,
 * `views: Object.values(views)`, a shape the walk already follows into the
 * barrel's modules. Read as an opaque call, it refused every site of every
 * scaffolded project (`not written [helper]`).
 *
 * ## What counts as a forwarding wrapper — and nothing else does
 *
 * A function the walk can prove hands back either `Object.values(p)` or `p`
 * itself, where `p` is its one parameter:
 *
 *  - bound at the top of its module by `const` (an arrow function or a function
 *    expression), or declared there by `function` and never assigned to in
 *    that module;
 *  - reached by its own name in the calling module, or through a named or
 *    default import of a relative module that exports it (directly, by
 *    `export { … }`, or re-exported from another relative module);
 *  - taking exactly one plain identifier parameter: no default, no rest, no
 *    destructuring;
 *  - neither `async` nor a generator;
 *  - whose body is that one expression, or a block holding only
 *    `return <it>;` — under `as`, `satisfies`, `!` and parentheses.
 *
 * The call must pass exactly one argument, not spread. Anything else — a
 * filter, a sort, a second statement, a parameter read twice — is not a
 * wrapper, and the walk keeps refusing the call as a `helper`: nothing is
 * guessed. The wrapper's own binding is not a site, so its other calls
 * (one per collection in the template) never make a site `shared`.
 */

import type TS from 'typescript';

type Ts = typeof TS;

/** The slice of a parsed module this reader needs. */
export interface WrapperModule {
  readonly path: string;
  readonly sf: TS.SourceFile;
}

/** How the reader reaches the modules a wrapper may be imported from. */
export interface WrapperModuleReader<M extends WrapperModule> {
  /** A RELATIVE specifier resolved to a project file; `null` for anything else. */
  resolveModule(from: M, specifier: string): string | null;
  /** The parsed module at an absolute path. */
  file(path: string): M;
}

/** What a wrapper call reads as: `Object.values(<argument>)`, or the argument itself. */
export type ForwardingWrapper = 'values' | 'identity';

function unwrap(ts: Ts, expr: TS.Expression): TS.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)
    || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e)) {
    e = e.expression;
  }
  return e;
}

function hasModifier(ts: Ts, node: TS.Node, kind: TS.SyntaxKind): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return !!mods?.some((m) => m.kind === kind);
}

/** The forwarding a function node performs, or undefined when it is not a forwarding wrapper. */
export function forwardingOf(
  ts: Ts,
  fn: TS.ArrowFunction | TS.FunctionExpression | TS.FunctionDeclaration,
): ForwardingWrapper | undefined {
  if (hasModifier(ts, fn, ts.SyntaxKind.AsyncKeyword)) return undefined;
  if (!ts.isArrowFunction(fn) && fn.asteriskToken) return undefined;
  if (fn.parameters.length !== 1) return undefined;
  const param = fn.parameters[0]!;
  if (param.dotDotDotToken || param.initializer || !ts.isIdentifier(param.name)) return undefined;
  const name = param.name.text;
  if (name === 'Object') return undefined;
  const body = fn.body;
  if (!body) return undefined;
  let returned: TS.Expression | undefined;
  if (ts.isBlock(body)) {
    const only = body.statements.length === 1 ? body.statements[0]! : undefined;
    returned = only && ts.isReturnStatement(only) ? only.expression : undefined;
  } else {
    returned = body;
  }
  if (!returned) return undefined;
  const e = unwrap(ts, returned);
  const isParam = (x: TS.Expression) => {
    const u = unwrap(ts, x);
    return ts.isIdentifier(u) && u.text === name;
  };
  if (isParam(e)) return 'identity';
  if (ts.isCallExpression(e) && e.arguments.length === 1 && !ts.isSpreadElement(e.arguments[0]!)
    && isParam(e.arguments[0]!)) {
    const callee = unwrap(ts, e.expression);
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
      && callee.expression.text === 'Object' && callee.name.text === 'values') {
      return 'values';
    }
  }
  return undefined;
}

/** Whether module code anywhere assigns to the module-level name `name`. */
function assignedTo(ts: Ts, sf: TS.SourceFile, name: string): boolean {
  let hit = false;
  const visit = (node: TS.Node): void => {
    if (hit) return;
    if (ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      && ts.isIdentifier(unwrap(ts, node.left)) && (unwrap(ts, node.left) as TS.Identifier).text === name) {
      hit = true;
      return;
    }
    node.forEachChild(visit);
  };
  visit(sf);
  return hit;
}

/** The forwarding of the function a module-level `const` or `function` named `name` binds. */
function localForwarding(ts: Ts, sf: TS.SourceFile, name: string): ForwardingWrapper | undefined {
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.name.text !== name) continue;
        if (!(stmt.declarationList.flags & ts.NodeFlags.Const) || !decl.initializer) return undefined;
        const init = unwrap(ts, decl.initializer);
        return ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? forwardingOf(ts, init) : undefined;
      }
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name && stmt.body) {
      return assignedTo(ts, sf, name) ? undefined : forwardingOf(ts, stmt);
    }
  }
  return undefined;
}

/**
 * Export `name` of `mod`, when it is a forwarding wrapper: its forwarding,
 * else undefined. Follows `export { … }` and named re-exports of relative
 * modules; never `export *` (which may be ambiguous).
 */
function exportedForwarding<M extends WrapperModule>(
  ts: Ts,
  reader: WrapperModuleReader<M>,
  mod: M,
  name: string,
  visiting: Set<string>,
): ForwardingWrapper | undefined {
  const key = `${mod.path}#${name}`;
  if (visiting.has(key)) return undefined;
  visiting.add(key);
  for (const stmt of mod.sf.statements) {
    if (ts.isVariableStatement(stmt) && hasModifier(ts, stmt, ts.SyntaxKind.ExportKeyword)) {
      if (stmt.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name)) {
        return localForwarding(ts, mod.sf, name);
      }
    } else if (ts.isFunctionDeclaration(stmt) && hasModifier(ts, stmt, ts.SyntaxKind.ExportKeyword)) {
      const exported = hasModifier(ts, stmt, ts.SyntaxKind.DefaultKeyword) ? 'default' : stmt.name?.text;
      if (exported !== name || !stmt.body) continue;
      return stmt.name && assignedTo(ts, mod.sf, stmt.name.text) ? undefined : forwardingOf(ts, stmt);
    } else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals && name === 'default') {
      const e = unwrap(ts, stmt.expression);
      if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return forwardingOf(ts, e);
      return ts.isIdentifier(e) ? localForwarding(ts, mod.sf, e.text) : undefined;
    } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) {
        if (el.isTypeOnly || el.name.text !== name) continue;
        const local = (el.propertyName ?? el.name).text;
        const specifier = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : undefined;
        if (specifier === undefined) return localForwarding(ts, mod.sf, local);
        const target = reader.resolveModule(mod, specifier);
        return target ? exportedForwarding(ts, reader, reader.file(target), local, visiting) : undefined;
      }
    }
  }
  return undefined;
}

/**
 * What a call of the identifier `name` in `file` reads as, when `name` is a
 * forwarding wrapper (see the header); undefined for anything else.
 */
export function forwardingWrapper<M extends WrapperModule>(
  ts: Ts,
  reader: WrapperModuleReader<M>,
  file: M,
  name: string,
): ForwardingWrapper | undefined {
  for (const stmt of file.sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause || stmt.importClause.isTypeOnly
      || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const clause = stmt.importClause;
    let imported: string | undefined;
    if (clause.name?.text === name) imported = 'default';
    const nb = clause.namedBindings;
    if (nb && ts.isNamedImports(nb)) {
      for (const el of nb.elements) if (!el.isTypeOnly && el.name.text === name) imported = (el.propertyName ?? el.name).text;
    }
    if (imported === undefined) continue;
    const target = reader.resolveModule(file, stmt.moduleSpecifier.text);
    return target ? exportedForwarding(ts, reader, reader.file(target), imported, new Set()) : undefined;
  }
  return localForwarding(ts, file.sf, name);
}
