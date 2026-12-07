// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { DATE_MACRO_UNITS, DATE_MACRO_WRAPPED_RE, isDateMacroToken } from './date-macros';

/**
 * The date-macro vocabulary (tokens, the parametrised grammar, the wrapped
 * form, the description tables) lives in `./date-macros` (#40029: zod-free, so
 * `@objectstack/spec/browser-safe` can serve it without the schema graph).
 * Re-exported here unchanged — the same objects — so every existing import
 * keeps working. This file keeps the two zod schemas over it.
 */
export * from './date-macros';

/**
 * Strict zod schema for the **token name** (the bit inside `{}`).
 * Accepts any fixed token or anything matching `DATE_MACRO_PARAM_RE`.
 */
export const DateMacroTokenSchema = z
  .string()
  .refine(isDateMacroToken, {
    message:
      'Unknown date macro. Must be a fixed token (see DATE_MACRO_TOKENS) ' +
      'or match {N_<unit>_(ago|from_now)} where unit is one of: ' +
      DATE_MACRO_UNITS.join(', '),
  });

/**
 * Zod schema for a complete placeholder string (`'{today}'`,
 * `'${30_days_ago}'`). Use as an opt-in refinement on filter values
 * to fail loudly on unknown tokens instead of silently sending them
 * to SQL.
 */
export const DateMacroPlaceholderSchema = z
  .string()
  .refine(
    (s) => {
      const m = s.match(DATE_MACRO_WRAPPED_RE);
      return !!m && isDateMacroToken(m[1]);
    },
    { message: 'Not a recognised {date-macro} placeholder' },
  );
export type DateMacroPlaceholder = z.input<typeof DateMacroPlaceholderSchema>;
