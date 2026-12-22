// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The snake_case identifier rule as plain values: `SnakeCaseIdentifierSchema`
 * (`./identifiers.zod.ts`) is built from the two constants, and
 * {@link isSnakeCaseIdentifier} is its verdict without the schema.
 *
 * Zod-free, so a browser checks a name without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/** The fewest characters a snake_case identifier has. */
export const SNAKE_CASE_IDENTIFIER_MIN_LENGTH = 2;

/** The characters a snake_case identifier takes: a letter first, then letters, digits and `_`. */
export const SNAKE_CASE_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]*$/;

/** Whether `value` is a snake_case identifier: the answer `SnakeCaseIdentifierSchema.safeParse(value).success` gives. */
export function isSnakeCaseIdentifier(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= SNAKE_CASE_IDENTIFIER_MIN_LENGTH
    && SNAKE_CASE_IDENTIFIER_PATTERN.test(value);
}
