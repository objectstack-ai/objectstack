/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from 'vitest';
import { SaveAlreadyStoredError, SaveNotConfirmedError, serverFaultMessage } from '@object-ui/core';
import { saveOutcomeMessage } from './saveOutcome';

/** The key asked for, with its values: which sentence, not its words. */
const t = (key: string, options: Record<string, unknown> = {}) =>
  options.button ? `${key}|${options.button}` : key;
const refused = (code: string) => Object.assign(new Error('for developers'), { httpStatus: 409, code });

describe('saveOutcomeMessage (objectstack#44545)', () => {
  it('names the button where the surface kept the entry, and the list where it did not', () => {
    expect(saveOutcomeMessage(new SaveNotConfirmedError(), t, { inForm: true }))
      .toBe('form.saveOutcome.unconfirmed|form.saveOutcome.checkAgain');
    expect(saveOutcomeMessage(new SaveNotConfirmedError(), t)).toBe('form.saveOutcome.unconfirmedList');
  });

  it('never offers "Check again" for a server that cannot tell a repeat apart', () => {
    expect(saveOutcomeMessage(new SaveNotConfirmedError(undefined, { canAskAgain: false }), t, { inForm: true }))
      .toBe('form.saveOutcome.unconfirmedList');
    expect(saveOutcomeMessage(refused('ERR_TRANSACTION_OUTCOME_UNKNOWN'), t, { inForm: true }))
      .toBe('form.saveOutcome.unconfirmedList');
  });

  it.each([
    [new SaveAlreadyStoredError(), 'alreadySaved'],
    [refused('ERR_TRANSACTION_BUSY'), 'busy'],
    [refused('ERR_TRANSACTION_ENDED'), 'interrupted'],
    [refused('ERR_TRANSACTION_TIME_LIMIT'), 'tooLarge'],
    [refused('BATCH_TOO_LARGE'), 'tooLarge'],
  ])('%s: %s', (err, sentence) => {
    expect(saveOutcomeMessage(err, t, { inForm: true })).toBe(`form.saveOutcome.${sentence}`);
  });

  // objectstack#42846 — a record saved on its own is not repeated by the
  // adapter, so the browser's own error for a request without an answer arrives.
  it.each([
    'Failed to fetch',
    'Failed to fetch (demo.example.com)',
    'NetworkError when attempting to fetch resource.',
    'Load failed',
    'The network connection was lost.',
    'The Internet connection appears to be offline.',
  ])('a request nobody answered is not known to be stored: %s', (message) => {
    expect(saveOutcomeMessage(new TypeError(message), t, { inForm: true })).toBe('form.saveOutcome.unconfirmedList');
  });

  it('reads a commit whose answer was lost as `serverFaultMessage` does, key and English (objectstack#46557)', () => {
    const lost = Object.assign(new Error('Internal server error'), { httpStatus: 500, code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN' });
    const both = (key: string, options: Record<string, unknown> = {}) => `${key}|${options.defaultValue}`;
    expect(serverFaultMessage(lost, both)).toBe(saveOutcomeMessage(lost, both));
  });

  it('leaves every other failure to its own words', () => {
    expect(saveOutcomeMessage(refused('CONCURRENT_UPDATE'), t)).toBeNull();
    // A fault in the code, and a server's own sentence, are no lost connection.
    expect(saveOutcomeMessage(new TypeError("Cannot read properties of undefined (reading 'id')"), t)).toBeNull();
    expect(saveOutcomeMessage(Object.assign(new Error('Failed to fetch'), { httpStatus: 502 }), t)).toBeNull();
    expect(saveOutcomeMessage(null, t)).toBeNull();
  });
});
