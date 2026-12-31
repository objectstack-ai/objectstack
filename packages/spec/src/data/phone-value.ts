// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shape a `phone` field's value must have: at least five characters, each
 * a digit, whitespace or one of `+ ( ) - .`. Anything else is refused with
 * `invalid_phone`.
 *
 * One pattern for the server's record validator and the Console's forms, so a
 * form refuses exactly what the server refuses, before the value is sent. It
 * checks the characters, not that the number exists: `12345` passes. A blank
 * value is the `required` check's, never this pattern's.
 *
 * ⛔ Not the `format: 'phone'` validation rule an object declares over a field:
 * that rule has its own, stricter pattern.
 */
export const PHONE_FIELD_VALUE_RE = /^[+()\-\s\d.]{5,}$/;
