// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Author-time expression validation for the metadata inspectors (ADR-0032).
 *
 * The GUI is a first-class author surface, so the same rule the build and the
 * `validate_expression` agent tool enforce must surface *here, as you type* —
 * not only on save/build. The #1 mistake (human or AI) is wrapping a field
 * reference in single `{…}` braces inside a CEL condition: `{x}` parses as a
 * CEL map literal and silently fails (issue #1491). We catch that and a couple
 * of other obvious shape errors, with the **same corrective message** the
 * server-side validator emits.
 *
 * The messages read the designer catalogue (`engine.flowExpr.*`) in the
 * `locale` the caller passes (objectui#10748); the en rows are the server's
 * words, and an absent locale reads them. The code spans inside a message are
 * code and read the same in every locale.
 *
 * A predicate that passes those shape checks is then judged by
 * `@objectstack/formula`'s `validateExpression` — the parse the server's
 * publish refuses an `expression-invalid` with — so a source that is not CEL
 * (a dangling operator: `record.name ==`) is flagged before it is saved, at the
 * condition and in the Problems panel. That refusal is the formula package's
 * own words, said in the `locale` where the designer catalogue has rows for its
 * code (`celRefusalWords.ts`) and as served otherwise. The `value` and `template` roles keep the
 * shape checks only.
 *
 * The bracket counts read the source without its quoted text and comments: a
 * `(` there is text. For a predicate they only choose the words — a plain
 * sentence, in the reader's language, where the parser says `Expected RPAREN,
 * got EOF` — and the parser alone decides whether there is a fault. A `value`
 * has no parser behind it, so there they are the whole check.
 */

import { validateExpression } from '@objectstack/formula';
import { celRefusalRows, celRefusalText } from '../celRefusalWords.js';
import { tFormat, tOptional } from '../i18n.js';

export type ExprFieldRole = 'predicate' | 'value' | 'template';

export interface ExprClientIssue {
  /** Self-correcting message: what is wrong + the correct form. */
  message: string;
  /** The formula package's own sentence, on a refusal of its own: what the server serves for the same fault. */
  served?: string;
}

/** A bare `{x}` that is NOT part of a `{{x}}` mustache hole. */
const SINGLE_BRACE_RE = /(?:^|[^{])\{\s*([A-Za-z_$][\w.$]*)\s*\}(?!\})/;

/**
 * A CEL comment or string literal, as the parser's lexer reads them: a triple
 * quote before a single one, and a backslash keeps the next character inside
 * the text. A text that is never closed runs to the end, so the missing quote
 * is not reported as a missing bracket.
 */
const CEL_TEXT_RE =
  /\/\/[^\n]*|'''(?:\\[\s\S]|[^\\])*?(?:'''|$)|"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)/g;

function balanced(src: string, open: string, close: string): boolean {
  let depth = 0;
  for (const ch of src) {
    if (ch === open) depth++;
    else if (ch === close) { depth--; if (depth < 0) return false; }
  }
  return depth === 0;
}

/**
 * Validate one expression for a field role. Returns `null` when clean, or an
 * issue with a corrective message. Empty/absent input is always clean.
 */
export function validateExpressionClient(role: ExprFieldRole, raw: unknown, locale?: string): ExprClientIssue | null {
  // Accept a bare string or an Expression envelope ({ dialect, source }).
  let source = '';
  let dialect: string | undefined;
  if (typeof raw === 'string') source = raw;
  else if (raw && typeof raw === 'object') {
    const env = raw as { dialect?: string; source?: string };
    dialect = env.dialect;
    source = env.source ?? '';
  }
  if (!source.trim()) return null;

  if (role === 'template') {
    if (dialect && dialect !== 'template') {
      return { message: tFormat('engine.flowExpr.templateDialect', locale, { dialect }) };
    }
    if (!balanced(source.replace(/\{\{/g, '').replace(/\}\}/g, ''), '{', '}')) {
      // crude: only flag obviously single-brace mustache misuse below
    }
    const m = SINGLE_BRACE_RE.exec(source);
    if (m) {
      return { message: tFormat('engine.flowExpr.singleBraceTemplate', locale, { ref: m[1] }) };
    }
    return null;
  }

  // predicate | value → CEL
  if (dialect && dialect !== 'cel') {
    return { message: tFormat('engine.flowExpr.celDialect', locale, { dialect }) };
  }
  const m = SINGLE_BRACE_RE.exec(source);
  if (m) {
    return { message: tFormat('engine.flowExpr.braceInCondition', locale, { ref: m[1] }) };
  }
  const refused = role === 'predicate'
    ? validateExpression('predicate', dialect ? { dialect, source } : source).errors
    : undefined;
  if (refused?.length === 0) return null;
  const code = source.replace(CEL_TEXT_RE, ' ');
  if (!balanced(code, '(', ')')) {
    return { message: tFormat('engine.flowExpr.unbalancedParens', locale, { source }) };
  }
  if (!balanced(code, '[', ']')) {
    return { message: tFormat('engine.flowExpr.unbalancedBrackets', locale, { source }) };
  }
  if (refused) {
    const say = (e: (typeof refused)[number]) =>
      celRefusalText(celRefusalRows(e), (key) => tOptional(key, locale)) ?? e.message;
    return {
      message: refused.map(say).join(' '),
      served: refused.map((e) => e.message).join(' '),
    };
  }
  return null;
}
