// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — whether an object spread into a literal would
 * bring a key back once the planner of `authored-source-codemod.ts` takes the
 * written one out.
 *
 * ## Why a removal asks, and a new value does not
 *
 * In `{ ...base, relatedList: true }` the written key hides whatever `base`
 * carries under that name. A new value for it still hides it. Taken out, on its
 * own or as the old key of a rename, it uncovers the value of `base`, so the
 * key is still in the loaded stack. The re-run over the written sources caught
 * that and put the edits back, without a word that the spread was the reason.
 *
 * ## What is read
 *
 * The keys of the spread object, through the planner's own source walk
 * ({@link SpreadKeyReader.object}): the same bindings, imports and helpers it
 * follows to a site, and nothing else. Beside that, two forms JavaScript itself
 * defines: `cond ? a : b` brings the keys of `a` or of `b`, and `cond && a`
 * those of `a` or none (as `undefined` brings none). Where the walk cannot follow the object, or not every
 * key of it is written there (a computed key, a value a schema parse may have
 * added defaults to), the answer is `unread`, and the planner leaves the site
 * as it does for a key that is there. Nothing is guessed.
 */

import type TS from 'typescript';

type Ts = typeof TS;

/** An object the walk read from the source. */
export interface SpreadObject<F> {
  readonly file: F;
  readonly node: TS.ObjectLiteralExpression;
  /** The keys a followed `Field.*` helper writes itself, by the call. */
  readonly helperKeys?: ReadonlyMap<string, string>;
  /** The `define*` or `.create` call the object is passed to, whose parse may add keys. */
  readonly parsedBy?: string;
}

/** What the planner's walk answers about a spread expression. */
export interface SpreadKeyReader<F> {
  /** The object literal `expr` leads to; `'none'` for a value that spreads no key; else why it cannot be read. */
  object(file: F, expr: TS.Expression): SpreadObject<F> | 'none' | { readonly unread: string };
  /** A property's key, or undefined when it is computed. */
  propName(name: TS.PropertyName): string | undefined;
}

/** Whether a spread carries a key: it does, it does not, or its keys cannot be read, and why. */
export type SpreadCarries = 'carries' | 'absent' | { readonly unread: string };

/** The answer over several sources of keys: any that carries it, else any that is unread. */
function either(answers: readonly SpreadCarries[]): SpreadCarries {
  return answers.find((a) => a === 'carries') ?? answers.find((a) => a !== 'absent') ?? 'absent';
}

/** Whether the object `expr` spreads carries `key`. */
export function spreadCarries<F>(ts: Ts, reader: SpreadKeyReader<F>, file: F, expr: TS.Expression, key: string): SpreadCarries {
  const again = (e: TS.Expression, from = file) => spreadCarries(ts, reader, from, e, key);
  if (ts.isParenthesizedExpression(expr)) return again(expr.expression);
  if (ts.isConditionalExpression(expr)) return either([again(expr.whenTrue), again(expr.whenFalse)]);
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return again(expr.right);
  if (ts.isIdentifier(expr) && expr.text === 'undefined') return 'absent';

  const read = reader.object(file, expr);
  if (read === 'none') return 'absent';
  if ('unread' in read) return read;
  if (read.helperKeys?.has(key)) return 'carries';
  return either([
    ...read.node.properties.map((p): SpreadCarries => {
      if (ts.isSpreadAssignment(p)) return again(p.expression, read.file);
      const name = p.name ? reader.propName(p.name) : undefined;
      if (name === undefined) return { unread: 'it has a computed key' };
      return name === key ? 'carries' : 'absent';
    }),
    read.parsedBy === undefined ? 'absent' : { unread: `\`${read.parsedBy}\` may add keys of its own` },
  ]);
}
