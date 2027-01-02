// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a bundled script does with its context: which capabilities it calls for,
 * and which members it reads that a sandboxed body does not have (#13718).
 *
 * The author of a `handler` function declares `capabilities`, and the build
 * refuses one it sees used and not declared. "Sees" cannot be a reading of text
 * here: a shared helper takes the context, or `ctx.api`, or a handle, under any
 * name (`note(c, m) { c.log.info(m) }`), and `rows.find(…)` on an array is not a
 * read of the database. So the context value itself is followed through the one
 * bundled file with TypeScript's own symbols: through parameters, defaults,
 * destructuring, returns, aliases and nested functions, to a fixpoint.
 *
 * ## What it does not see
 *
 * A context, or a part of it, kept in an object (`{ api: ctx.api }`), an array
 * or a class field; a member name computed at run time
 * (`ctx.api.object(n)[verb]()`); a function reached through one of those. Such
 * a use is not reported. The sandbox then refuses the call when it runs, as it
 * does for a hand-written body, so a miss is late and never a grant.
 *
 * ⛔ Never infer a grant from this reading: it can miss, and a list that is
 * filled in by a reader that can miss is wrong in silence.
 */

import ts from 'typescript';
import { SANDBOX_CAPABILITY_GATES } from '@objectstack/lint';

/** The slot a script runs in. */
export type HandlerSlot = 'hook' | 'action' | 'job' | 'upgrade script' | 'flow';

/** One use, at an offset of the traced text. */
export interface ContextUse {
  /** The capability (`api.write`), or the member (`ctx.submitted`). */
  readonly name: string;
  /** The use as the author would write it off the context: `ctx.api.object(…).update`. */
  readonly spelled: string;
  readonly offset: number;
}

export interface ContextTrace {
  /** The first call that needs each capability. */
  readonly capabilities: readonly ContextUse[];
  /** The first read of each context member below `ctx`, `ctx.api`, `ctx.api.object(…)` and `ctx.dispatch`. */
  readonly members: readonly ContextUse[];
}

const HANDLE = 'ctx.api.object()';
/** The values whose members are followed. Everything else read off the context is plain data. */
const FOLLOWED: ReadonlySet<string> = new Set([
  'ctx', HANDLE, 'ctx.dispatch', ...SANDBOX_CAPABILITY_GATES.map((gate) => `ctx.${gate.member}`),
]);

type FunctionNode = ts.FunctionExpression | ts.ArrowFunction | ts.FunctionDeclaration;

const isFunctionNode = (n: ts.Node): n is FunctionNode =>
  ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isFunctionDeclaration(n);

/** Expressions that hand their operand through unchanged. */
function unwrap(node: ts.Expression): ts.Expression {
  let e = node;
  while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
  return e;
}

/**
 * Follow the context through `text`, whose one statement is the wrapped script
 * `(async (input, ctx) => { … })`: the last parameter is the context.
 */
export function traceContext(text: string, slot: HandlerSlot): ContextTrace {
  const fileName = '/handler.js';
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const checker = ts.createProgram([fileName], { allowJs: true, noLib: true, noResolve: true, types: [] }, {
    getSourceFile: (f) => (f === fileName ? sf : undefined),
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (f) => f === fileName,
    readFile: () => text,
  }).getTypeChecker();

  const values = new Map<ts.Symbol, Set<string>>();
  const functions = new Map<ts.Symbol, Set<FunctionNode>>();
  const capabilities = new Map<string, ContextUse>();
  const members = new Map<string, ContextUse>();
  let changed = false;

  function learn<T>(into: Map<ts.Symbol, Set<T>>, symbol: ts.Symbol | undefined, items: Iterable<T>): void {
    if (!symbol) return;
    let set = into.get(symbol);
    for (const item of items) {
      if (set?.has(item)) continue;
      if (!set) into.set(symbol, (set = new Set()));
      set.add(item);
      changed = true;
    }
  }

  function note(into: Map<string, ContextUse>, name: string, path: string, node: ts.Node): void {
    const offset = node.getStart(sf);
    const held = into.get(name);
    if (held && held.offset <= offset) return;
    into.set(name, { name, spelled: path.replace('object()', 'object(…)'), offset });
  }

  const symbolOf = (id: ts.Identifier): ts.Symbol | undefined =>
    ts.isShorthandPropertyAssignment(id.parent)
      ? checker.getShorthandAssignmentValueSymbol(id.parent)
      : checker.getSymbolAtLocation(id);

  /** `value.member`, for each value that is followed. */
  function member(of: readonly string[], name: string, node: ts.Node): string[] {
    const out: string[] = [];
    for (const value of of) {
      if (!FOLLOWED.has(value)) continue;
      const path = `${value}.${name}`;
      note(members, path, path, node);
      out.push(path);
    }
    return out;
  }

  /** Bind a name, or an object pattern, to values. */
  function bind(name: ts.BindingName, to: readonly string[]): void {
    if (to.length === 0) return;
    if (ts.isIdentifier(name)) {
      learn(values, checker.getSymbolAtLocation(name), to);
      return;
    }
    if (!ts.isObjectBindingPattern(name)) return;
    for (const element of name.elements) {
      if (element.dotDotDotToken) {
        // `const { input, ...rest } = ctx`: `rest` still has the other members.
        bind(element.name, to);
        continue;
      }
      const key = element.propertyName ?? element.name;
      if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) bind(element.name, member(to, key.text, element));
    }
  }

  function functionsOf(node: ts.Expression | undefined): FunctionNode[] {
    if (!node) return [];
    const e = unwrap(node);
    if (isFunctionNode(e)) return [e];
    if (ts.isIdentifier(e)) return [...(functions.get(symbolOf(e)!) ?? [])];
    if (ts.isConditionalExpression(e)) return [...functionsOf(e.whenTrue), ...functionsOf(e.whenFalse)];
    return [];
  }

  /** Answers of one round. A round reads what the round before it learnt, so the loop below settles them. */
  let answered = new Map<ts.Node, string[]>();

  function returned(fn: FunctionNode): string[] {
    const known = answered.get(fn);
    if (known) return known;
    const out: string[] = [];
    answered.set(fn, out);
    if (fn.body && !ts.isBlock(fn.body)) out.push(...valueOf(fn.body));
    else if (fn.body) {
      const visit = (n: ts.Node): void => {
        if (isFunctionNode(n) || ts.isMethodDeclaration(n) || ts.isClassLike(n)) return;
        if (ts.isReturnStatement(n) && n.expression) out.push(...valueOf(n.expression));
        ts.forEachChild(n, visit);
      };
      visit(fn.body);
    }
    return out;
  }

  function valueOf(node: ts.Expression): string[] {
    const e = unwrap(node);
    if (ts.isIdentifier(e)) return [...(values.get(symbolOf(e)!) ?? [])];
    const known = answered.get(e);
    if (known) return known;
    const out: string[] = [];
    answered.set(e, out);
    if (ts.isPropertyAccessExpression(e)) out.push(...member(valueOf(e.expression), e.name.text, e));
    else if (ts.isElementAccessExpression(e)) {
      if (ts.isStringLiteralLike(e.argumentExpression)) {
        out.push(...member(valueOf(e.expression), e.argumentExpression.text, e));
      }
    } else if (ts.isConditionalExpression(e)) out.push(...valueOf(e.whenTrue), ...valueOf(e.whenFalse));
    else if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.EqualsToken || op === ts.SyntaxKind.CommaToken) out.push(...valueOf(e.right));
      else if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken
        || op === ts.SyntaxKind.AmpersandAmpersandToken) out.push(...valueOf(e.left), ...valueOf(e.right));
    } else if (ts.isCallExpression(e)) out.push(...called(e));
    return out;
  }

  /** What a call answers, having noted the gate it goes through and handed its arguments on. */
  function called(call: ts.CallExpression): string[] {
    const out: string[] = [];
    for (const path of valueOf(call.expression)) {
      if (path === 'ctx.api.object') out.push(HANDLE);
      if (path === 'ctx.api.transaction') for (const fn of functionsOf(call.arguments[0])) out.push(...returned(fn));
      for (const gate of SANDBOX_CAPABILITY_GATES) {
        // The gate table knows two kinds of body; a job's context has the action's members.
        if (!gate.kinds.includes(slot === 'hook' ? 'hook' : 'action')) continue;
        const gated = gate.shape === 'called-with-argument'
          ? path === `ctx.${gate.member}` && call.arguments.length > 0
          : gate.leaves.some((leaf) => path === `${gate.shape === 'object-leaf' ? HANDLE : `ctx.${gate.member}`}.${leaf}`);
        if (gated) note(capabilities, gate.token, path, call);
      }
    }
    for (const fn of functionsOf(call.expression)) {
      fn.parameters.forEach((parameter, i) => {
        const argument = call.arguments[i];
        if (!argument || parameter.dotDotDotToken) return;
        bind(parameter.name, valueOf(argument));
        if (ts.isIdentifier(parameter.name)) {
          learn(functions, checker.getSymbolAtLocation(parameter.name), functionsOf(argument));
        }
      });
      out.push(...returned(fn));
    }
    return out;
  }

  function visit(node: ts.Node): void {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && node.initializer) {
      bind(node.name, valueOf(node.initializer));
      if (ts.isIdentifier(node.name)) {
        learn(functions, checker.getSymbolAtLocation(node.name), functionsOf(node.initializer));
      }
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      learn(functions, checker.getSymbolAtLocation(node.name), [node]);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isIdentifier(node.left)) {
      learn(values, symbolOf(node.left), valueOf(node.right));
      learn(functions, symbolOf(node.left), functionsOf(node.right));
    } else if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      valueOf(node);
    }
    ts.forEachChild(node, visit);
  }

  const statement = sf.statements[0];
  const script = statement && ts.isExpressionStatement(statement) ? unwrap(statement.expression) : undefined;
  if (!script || !ts.isArrowFunction(script)) return { capabilities: [], members: [] };
  bind(script.parameters[script.parameters.length - 1].name, ['ctx']);
  // Each round can only add to finite sets, so this ends; the bound is a guard, not a budget.
  for (let round = 0; round < 50; round++) {
    changed = false;
    answered = new Map();
    visit(sf);
    if (!changed) break;
  }
  const inOrder = (uses: Map<string, ContextUse>): ContextUse[] => [...uses.values()].sort((a, b) => a.offset - b.offset);
  return { capabilities: inOrder(capabilities), members: inOrder(members) };
}
