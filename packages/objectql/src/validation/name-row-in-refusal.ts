// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ValidationError, authoredEntriesOf } from './record-validator.js';

/**
 * The refusal of a write that matches several rows, naming the row it is
 * about: `(record ID)` after each entry's text.
 *
 * [#44987] An entry with two texts takes the id on the author's text only.
 * Its `message` is a sentence for the person, and a record id is not one of
 * its words.
 */
export function nameRowInRefusal(err: ValidationError, id: unknown): ValidationError {
  const named = (text: string) => `${text} (record ${String(id)})`;
  return new ValidationError(authoredEntriesOf(err).map((f) => (f.developerMessage === undefined
    ? { ...f, message: named(f.message) }
    : { ...f, developerMessage: named(f.developerMessage) })));
}
