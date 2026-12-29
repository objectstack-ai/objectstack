/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The one reader of a save refused for its size (objectstack#45358). */
import { describe, it, expect } from 'vitest';
import { saveTooLargeMessage } from './saveTooLarge';

const refusal = (extra: Record<string, unknown>) => Object.assign(new Error('Batch too large'), extra);
const t = (key: string, options?: Record<string, unknown>) =>
  `${key}|${String(options?.changes)}|${String(options?.max)}|${String(options?.over)}`;

describe('saveTooLargeMessage', () => {
  it('says the numbers the server answered, whichever cap it is configured with', () => {
    const details = { code: 'BATCH_TOO_LARGE', count: 501, max: 200 };
    expect(saveTooLargeMessage(refusal({ httpStatus: 400, code: 'BATCH_TOO_LARGE', details }), t))
      .toBe('form.saveTooLarge|501|200|301');
    // The code on the body alone.
    expect(saveTooLargeMessage(refusal({ details: { ...details, max: 500 } }), t)).toBe('form.saveTooLarge|501|500|1');
  });

  it.each([
    ['another refusal', refusal({ httpStatus: 400, code: 'VALIDATION_FAILED', details: { count: 201, max: 200 } })],
    ['a refusal for size that names no numbers', refusal({ httpStatus: 400, code: 'BATCH_TOO_LARGE' })],
    ['a rejected fetch', new TypeError('Failed to fetch')],
    ['nothing', undefined],
    ['a string', 'BATCH_TOO_LARGE'],
  ])('is null for %s', (_name, err) => {
    expect(saveTooLargeMessage(err, t)).toBeNull();
  });
});
