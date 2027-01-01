// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the engine refuses about a visibility predicate that PARSES (#46879).
 *
 * `validate-visibility-predicates.ts` judges whether a predicate parses on every
 * surface. This module answers the next question, for the surfaces that ask it:
 * will the engine refuse the predicate on every evaluation, whatever is bound?
 * Today that is an app navigation entry's `visible`. A page component's and a
 * form's `visibleWhen` do not ask it: the ruling quoted in that module's
 * §Function existence keeps general type checking off them.
 *
 * ## Why this is never a false positive
 *
 * The verdict is the engine's, asked twice. `compile` type-checks the source
 * with every root untyped, so what it refuses is a fact of the text:
 * `1 + "x" > 2`, `data.?total > 1`. `evaluate` runs the same check before it
 * reads any value. The two differ in one corner: a time compared with a bare
 * type name (`today() == string`) is refused by `compile` and answered by
 * `evaluate`. So a refusal counts only when `evaluate`, with nothing bound,
 * refuses it with the same words.
 *
 * A fault that depends on a value stays silent: `data.total > 1` on a null total,
 * `current_user.positions > 1`, an unbound root. So does a null guard that
 * guards nothing, which is `validate-null-guards.ts`' subject.
 */

import { celEngine, firstUnknownFunctionCall } from '@objectstack/formula';

export type EngineRefusal =
  | { kind: 'unknown-function'; name: string; detail: string }
  | { kind: 'has-argument'; detail: string }
  /** `optional`: the refused operand is an optional read (`a.?b`), which has its own remedy. */
  | { kind: 'type'; optional: boolean; detail: string };

/** The engine's own one-line wording. */
const firstLine = (message: string): string => message.split('\n')[0]!.trim();

/**
 * Why the engine refuses `source` on every evaluation, or `null` when it may
 * evaluate. Ask it only about a source that parses: a syntax or size refusal
 * answers `null` here and is the caller's other check.
 */
export function engineRefusal(source: string): EngineRefusal | null {
  const compiled = celEngine.compile(source);
  if (compiled.ok || compiled.error.kind !== 'type') return null;
  const detail = firstLine(compiled.error.message);

  const evaluated = celEngine.evaluate({ dialect: 'cel', source }, {});
  if (evaluated.ok || firstLine(evaluated.error.message) !== detail) return null;

  const unknown = firstUnknownFunctionCall(source);
  if (unknown) return { kind: 'unknown-function', ...unknown };
  if (detail.startsWith('has() invalid argument')) return { kind: 'has-argument', detail };
  return { kind: 'type', optional: detail.includes('optional<'), detail };
}
