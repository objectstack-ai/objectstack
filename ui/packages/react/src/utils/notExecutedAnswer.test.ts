/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The one reader of "the environment is starting, this save was not executed"
 * (objectstack#43218). Only the declared answer may say so: a save that got no
 * answer, or a bare 503, may have been written.
 */
import { describe, it, expect } from 'vitest';
import { isNotExecutedAnswer, notExecutedSaveMessage } from './notExecutedAnswer';

const DECLARED = { httpStatus: 503, retryable: true, retryAfterSeconds: 15 };
const refusal = (extra: Record<string, unknown>) => Object.assign(new Error('Service Unavailable'), extra);
const t = (key: string) => key;

describe('isNotExecutedAnswer', () => {
  it('is true for the declared answer, on the SDK error and on an error carrying `status`', () => {
    expect(isNotExecutedAnswer(refusal(DECLARED))).toBe(true);
    expect(isNotExecutedAnswer(refusal({ status: 503, retryable: true, retryAfterSeconds: 1 }))).toBe(true);
  });

  it.each([
    ['a plain 503', refusal({ httpStatus: 503 })],
    ['a 503 with no wait', refusal({ httpStatus: 503, retryable: true })],
    ['a 503 with a zero wait', refusal({ ...DECLARED, retryAfterSeconds: 0 })],
    ['a 503 with a non-number wait', refusal({ ...DECLARED, retryAfterSeconds: '15' })],
    ['a 503 declared not retryable', refusal({ ...DECLARED, retryable: false })],
    ['another status with the same fields', refusal({ ...DECLARED, httpStatus: 500 })],
    ['a rate limit', refusal({ httpStatus: 429, retryable: true, details: { retryAfterSeconds: 15 } })],
    ['a refused value', refusal({ httpStatus: 400, code: 'VALIDATION_FAILED' })],
    ['a rejected fetch', new TypeError('Failed to fetch')],
    ['a timeout', new DOMException('The operation timed out.', 'TimeoutError')],
    ['nothing', undefined],
    ['a string', '503'],
  ])('is false for %s', (_name, err) => {
    expect(isNotExecutedAnswer(err)).toBe(false);
    expect(notExecutedSaveMessage(err, t)).toBeNull();
  });

  it('is false when an earlier operation of the same save stayed written', () => {
    const details = (committedOperations: unknown[]) => refusal({ ...DECLARED, details: { committedOperations } });
    expect(isNotExecutedAnswer(details([{ index: 0 }]))).toBe(false);
    expect(isNotExecutedAnswer(details([]))).toBe(true);
  });
});

describe('notExecutedSaveMessage', () => {
  it('names the button to press again: Save, or the label the surface gives; none when there is none', () => {
    const named = (key: string, options?: Record<string, unknown>) => `${key}|${String(options?.button ?? '')}`;
    const say = (options?: { button?: string | null }) => notExecutedSaveMessage(refusal(DECLARED), named, options);
    expect(say()).toBe('form.environmentStarting|common.save|');
    expect(say({ button: 'Create' })).toBe('form.environmentStarting|Create');
    expect(say({ button: null })).toBe('form.environmentStartingNoButton|');
  });
});
