// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Reading an exported app's `objectstack.config.ts` as source, never by running
 * it: the default-exported `defineStack({ … })` object literal, its `manifest`
 * literal, and the install modes that literal declares. Shared by the exporter,
 * which edits the config (`trial-package.ts`), and the gallery check, which
 * judges it (`check.ts`), so what the one writes the other reads alike.
 *
 * The TypeScript compiler API is handed in by the caller (`ts`), never
 * imported here: the exporter loads it when an export edits a config, the
 * check when it judges one.
 */

import type * as TS from 'typescript';

/** The TypeScript compiler API, as the caller loaded it. */
export type Ts = typeof import('typescript');

/** The config parsed as the file it is. */
export function parseConfig(ts: Ts, source: string): TS.SourceFile {
  return ts.createSourceFile('objectstack.config.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** The object literal `export default defineStack({ … })` hands over, or `undefined`. */
export function defaultStackLiteral(ts: Ts, file: TS.SourceFile): TS.ObjectLiteralExpression | undefined {
  for (const s of file.statements) {
    if (!ts.isExportAssignment(s) || s.isExportEquals) continue;
    let e = s.expression;
    while (ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isAsExpression(e)) e = e.expression;
    if (!ts.isCallExpression(e) || !ts.isIdentifier(e.expression) || e.expression.text !== 'defineStack') return undefined;
    const arg = e.arguments[0];
    return arg !== undefined && ts.isObjectLiteralExpression(arg) ? arg : undefined;
  }
  return undefined;
}

/** A property's name as written (`name:` or `'name':`), or `undefined` for a computed or spread one. */
export function propertyName(ts: Ts, p: TS.ObjectLiteralElementLike): string | undefined {
  return p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;
}

/**
 * The `manifest:` the stack literal declares, read as written: the object
 * literal, or why there is none to read (no default-exported `defineStack`
 * literal, no `manifest` key, a value that is not an object literal, or a
 * spread in the stack literal that may carry one).
 */
export function stackManifestLiteral(ts: Ts, file: TS.SourceFile): { literal: TS.ObjectLiteralExpression } | { refusal: string } {
  const stack = defaultStackLiteral(ts, file);
  if (!stack) return { refusal: 'objectstack.config.ts does not default-export `defineStack({ … })` with an object literal' };
  let found: TS.ObjectLiteralElementLike | undefined;
  for (const p of stack.properties) {
    if (ts.isSpreadAssignment(p)) return { refusal: 'objectstack.config.ts spreads a value into `defineStack({ … })`, which may declare its `manifest:`' };
    if (propertyName(ts, p) === 'manifest') found = p;
  }
  if (!found) return { refusal: 'objectstack.config.ts declares no `manifest:` in `defineStack({ … })`' };
  if (!ts.isPropertyAssignment(found) || !ts.isObjectLiteralExpression(found.initializer)) {
    return { refusal: 'the `manifest:` of objectstack.config.ts is not an object literal, so its install modes cannot be read as written' };
  }
  return { literal: found.initializer };
}

/**
 * The install modes the config's `manifest` declares, read as written: the
 * string literals of its `installModes` array literal (`[]` when the key is
 * absent: the platform then reads `['managed']`), or why they cannot be read
 * (the manifest cannot be, it spreads a value, or `installModes` is not an
 * array literal of string literals).
 */
export function declaredInstallModes(ts: Ts, source: string): { modes: string[]; declared: boolean } | { refusal: string } {
  const manifest = stackManifestLiteral(ts, parseConfig(ts, source));
  if ('refusal' in manifest) return manifest;
  let declared: TS.ObjectLiteralElementLike | undefined;
  for (const p of manifest.literal.properties) {
    if (ts.isSpreadAssignment(p)) return { refusal: 'the `manifest:` of objectstack.config.ts spreads a value, which may declare `installModes`' };
    if (propertyName(ts, p) === 'installModes') declared = p;
  }
  if (!declared) return { modes: [], declared: false };
  const value = ts.isPropertyAssignment(declared) ? declared.initializer : undefined;
  if (!value || !ts.isArrayLiteralExpression(value) || !value.elements.every((e) => ts.isStringLiteral(e))) {
    return { refusal: '`manifest.installModes` in objectstack.config.ts is not a list of string literals, so it cannot be read as written' };
  }
  return { modes: value.elements.map((e) => (e as TS.StringLiteral).text), declared: true };
}
