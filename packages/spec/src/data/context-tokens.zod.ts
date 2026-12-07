// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { CONTEXT_TOKENS, CONTEXT_TOKEN_WRAPPED_RE, isContextToken } from './context-tokens';

/**
 * The context-token vocabulary (the session and record tokens, the wrapped
 * forms, the description and suggestion tables, the filter-token classifier)
 * lives in `./context-tokens` (#40029: zod-free, so
 * `@objectstack/spec/browser-safe` can serve it without the schema graph).
 * Re-exported here unchanged — the same objects — so every existing import
 * keeps working. This file keeps the two zod schemas over it.
 */
export * from './context-tokens';

/** Strict zod schema for the **token name** (the bit inside `{}`). */
export const ContextTokenSchema = z
  .string()
  .refine(isContextToken, {
    message: `Unknown context token. Must be one of: ${CONTEXT_TOKENS.join(', ')}`,
  });

/**
 * Zod schema for a complete placeholder string (`'{current_user_id}'`).
 * Use as an opt-in refinement on filter values to fail loudly on unknown
 * tokens instead of silently sending them to SQL.
 */
export const ContextTokenPlaceholderSchema = z
  .string()
  .refine(
    (s) => {
      const m = s.match(CONTEXT_TOKEN_WRAPPED_RE);
      return !!m && isContextToken(m[1]);
    },
    { message: 'Not a recognised {context-token} placeholder' },
  );
export type ContextTokenPlaceholder = z.input<typeof ContextTokenPlaceholderSchema>;
