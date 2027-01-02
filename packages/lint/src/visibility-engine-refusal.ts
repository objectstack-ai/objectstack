// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the engine refuses about a visibility predicate that PARSES (#46879).
 *
 * `validate-visibility-predicates.ts` judges whether a predicate parses on every
 * surface. This module answers the next question: does the engine refuse the
 * predicate for what its text says, whatever is bound? That module asks it of a page
 * component's, a form section's and a form field's `visibleWhen` (ruling
 * 8281038699, its §Type faults) and of an app navigation entry's `visible`. A
 * metadata-editing form is not asked about: the engine does not read it.
 *
 * ## What counts as refused
 *
 * The verdict is the engine's, asked twice. `compile` type-checks the source
 * with every root untyped, so what it refuses is a fact of the text:
 * `1 + "x" > 2`, `data.?total > 1`. `evaluate` runs the same check before it
 * reads any value. The two differ in one corner: a time compared with a bare
 * type name (`today() == string`) is refused by `compile` and answered by
 * `evaluate`, with the same constant for every record. So a refusal counts when `evaluate`, with nothing bound,
 * refuses it with the same words: the predicate never evaluates.
 *
 * One more refusal counts without that agreement (#48174): a function of the
 * library handed an optional value with no default, `isBlank(record.?a)`.
 * `compile` refuses it after the type check `evaluate` shares, and `evaluate`
 * only when it reaches the call, in other words. The call is as certain to
 * fail, but the predicate is not: `has(record.a) || isBlank(record.?a)` answers
 * for a record that carries `a`. It is refused all the same, as at every other
 * place, and {@link EngineRefusal}'s `call` says which of the two it is, so no
 * text claims that such a predicate never evaluates. It is told from the corner
 * above by the optional type the engine names in the fault, which a time
 * compared with a type name never has.
 *
 * A fault that depends on a value stays silent: `data.total > 1` on a null total,
 * `current_user.positions > 1`, an unbound root. So does a null guard that
 * guards nothing, which is `validate-null-guards.ts`' subject.
 */

import { celEngine, firstUnknownFunctionCall, validateExpression } from '@objectstack/formula';

export type EngineRefusal =
  | { kind: 'unknown-function'; name: string; detail: string }
  | { kind: 'has-argument'; detail: string }
  /** `optional`: the refused operand is an optional read (`a.?b`), which has its own remedy. */
  | { kind: 'type'; optional: boolean; detail: string; call?: RefusedCall };

/**
 * A call that fails wherever it is reached, in a predicate that may answer
 * without it. `remedy` is the one line that says what to write instead.
 */
export interface RefusedCall {
  /** The call with the types it was handed, as the engine quotes it: `isBlank(optional<dyn>)`. */
  name: string;
  remedy: string;
}

/** The engine's own one-line wording. */
const firstLine = (message: string): string => message.split('\n')[0]!.trim();

/**
 * The call and its way out, in the spellings `validateExpression` names for the
 * same source (`cel-optional-read`). It names none where the optional is no read
 * (`optional.of(1)`) or comes by another name (`cel.bind`).
 */
function refusedCall(source: string, detail: string): RefusedCall {
  const name = /'(.+?)'/.exec(detail)?.[1] ?? 'a function';
  const error = validateExpression('predicate', source).errors.find((e) => e.code === 'cel-optional-read');
  const read = error?.code === 'cel-optional-read' ? error.params.reads[0] : undefined;
  if (read?.nullTest) {
    return { name, remedy: `\`${read.reference}\` is an optional read: give it a null default, \`${read.nullTest}\`` };
  }
  if (read?.defaulted) {
    const plain = read.guarded ? `write the plain read behind its guard, \`${read.guarded}\`, or ` : '';
    return { name, remedy: `\`${read.reference}\` is an optional read: ${plain}give it a default, \`${read.defaulted}\`` };
  }
  return { name, remedy: 'an optional value needs a default before a function takes it: add `.orValue(null)`, or the default you mean' };
}

/**
 * Why the engine refuses `source` for what its text says, or `null` when it does
 * not. Without a `call`, it refuses it on every evaluation. Ask it only about a source that parses: a syntax or size refusal
 * answers `null` here and is the caller's other check.
 */
export function engineRefusal(source: string): EngineRefusal | null {
  const compiled = celEngine.compile(source);
  if (compiled.ok || compiled.error.kind !== 'type') return null;
  const detail = firstLine(compiled.error.message);

  const evaluated = celEngine.evaluate({ dialect: 'cel', source }, {});
  const optional = detail.includes('optional<');
  if (evaluated.ok || firstLine(evaluated.error.message) !== detail) {
    return optional ? { kind: 'type', optional, detail, call: refusedCall(source, detail) } : null;
  }

  const unknown = firstUnknownFunctionCall(source);
  if (unknown) return { kind: 'unknown-function', ...unknown };
  if (detail.startsWith('has() invalid argument')) return { kind: 'has-argument', detail };
  return { kind: 'type', optional, detail };
}
