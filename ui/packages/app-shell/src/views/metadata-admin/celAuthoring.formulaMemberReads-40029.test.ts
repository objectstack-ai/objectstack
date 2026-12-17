/**
 * objectstack#40029 batch 11 — every `import()` of `@objectstack/formula` (or
 * one of its subpath entries) in app-shell is read by STATIC MEMBER only, in
 * its own `.then((m) => …)`.
 *
 * The console's first load imports `@objectstack/formula` statically, so a
 * dynamic import of it shares that module. The bundler keeps only the exports
 * it can see being read, and it sees them only as `m.<name>` inside the
 * `.then` callback chained directly on the `import()`. Hand the namespace on
 * whole, pass it to a function, spread it, or read it through
 * `Promise.all([import(…)])` with an array destructure, and every export stays
 * on the first load, with the engine's synchronous `@objectstack/spec` parses
 * and zod. Measured on this batch: the `Promise.all` spelling put back ~140 KB
 * gzip and 18 zod modules (1,509,245 vs 1,369,602 B with batch 12's cut).
 *
 * Reverse verification (predicted, then run): rewrite `loadFormula` back to
 * `Promise.all([import('@objectstack/formula'), …]).then(([m]) => …)` and the
 * first case goes red naming `celAuthoring.ts`.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_SHELL_SRC = path.resolve(THIS_DIR, '../..');

/** The modules that load the formula engine on demand, and how many imports each holds. */
const LOADERS: ReadonlyArray<{ rel: string; imports: number }> = [
  { rel: 'views/metadata-admin/celAuthoring.ts', imports: 2 },
  { rel: 'providers/evalPermissionsLoader.ts', imports: 1 },
];

interface Finding {
  specifier: string;
  problem: string | null;
}

function isFormulaImport(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node)
    && node.expression.kind === ts.SyntaxKind.ImportKeyword
    && node.arguments.length === 1
    && ts.isStringLiteral(node.arguments[0]!)
    && /^@objectstack\/formula(\/|$)/.test((node.arguments[0] as ts.StringLiteral).text)
  );
}

/** Judge one `import()`: chained `.then(param => …)` that reads `param` only as `param.<name>`. */
function judge(call: ts.CallExpression): Finding {
  const specifier = (call.arguments[0] as ts.StringLiteral).text;
  const access = call.parent;
  if (!access || !ts.isPropertyAccessExpression(access) || access.name.text !== 'then') {
    return { specifier, problem: 'not chained directly as `import(…).then(…)`' };
  }
  const thenCall = access.parent;
  if (!thenCall || !ts.isCallExpression(thenCall) || thenCall.expression !== access) {
    return { specifier, problem: '`.then` is not called' };
  }
  const onFulfilled = thenCall.arguments[0];
  if (!onFulfilled || !(ts.isArrowFunction(onFulfilled) || ts.isFunctionExpression(onFulfilled))) {
    return { specifier, problem: 'the `.then` callback is not an inline function' };
  }
  const param = onFulfilled.parameters[0];
  if (onFulfilled.parameters.length !== 1 || !param || !ts.isIdentifier(param.name)) {
    return { specifier, problem: 'the namespace is destructured or not taken as one plain parameter' };
  }
  const name = param.name.text;
  let problem: string | null = null;
  const visit = (node: ts.Node): void => {
    if (problem) return;
    if (ts.isIdentifier(node) && node.text === name && node !== param.name) {
      const parent = node.parent;
      const readAsMember =
        parent && ts.isPropertyAccessExpression(parent) && parent.expression === node;
      if (!readAsMember) problem = `the namespace \`${name}\` escapes (used other than \`${name}.<name>\`)`;
    }
    ts.forEachChild(node, visit);
  };
  visit(onFulfilled.body);
  return { specifier, problem };
}

function findingsOf(source: string, fileName: string): Finding[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Finding[] = [];
  const walk = (node: ts.Node): void => {
    if (isFormulaImport(node)) out.push(judge(node));
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return out;
}

describe('formula is read by static member at every on-demand import (objectstack#40029)', () => {
  for (const { rel, imports } of LOADERS) {
    it(`${rel}: every formula import() is read as m.<name> in its own .then`, () => {
      const findings = findingsOf(readFileSync(path.join(APP_SHELL_SRC, rel), 'utf8'), rel);
      expect(findings.map((f) => f.specifier)).toHaveLength(imports);
      expect(findings.filter((f) => f.problem !== null)).toEqual([]);
    });
  }

  it('the judge refuses each escaping spelling (counter-probe)', () => {
    const cases: Record<string, string> = {
      promiseAll: "Promise.all([import('@objectstack/formula')]).then(([m]) => m.validateExpression);",
      handedOn: "import('@objectstack/formula').then((m) => use(m));",
      spread: "import('@objectstack/formula').then((m) => ({ ...m }));",
      destructured: "import('@objectstack/formula').then(({ validateExpression }) => validateExpression);",
      awaited: "const m = await import('@objectstack/formula/formula-return');",
    };
    for (const [label, source] of Object.entries(cases)) {
      const findings = findingsOf(source, `${label}.ts`);
      expect(findings, label).toHaveLength(1);
      expect(findings[0]!.problem, label).not.toBeNull();
    }
    const ok = findingsOf(
      "import('@objectstack/formula').then((m) => ({ a: m.validateExpression, b: m.ExpressionEngine }));",
      'ok.ts',
    );
    expect(ok).toEqual([{ specifier: '@objectstack/formula', problem: null }]);
  });
});
