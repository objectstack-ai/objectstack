/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from 'vitest';
import { SaveAlreadyStoredError, SaveNotConfirmedError } from '@object-ui/core';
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

  it('says the numbers of a batch refused for its size, where the server named them (objectstack#45358)', () => {
    const details = { code: 'BATCH_TOO_LARGE', count: 201, max: 200 };
    expect(saveOutcomeMessage(Object.assign(refused('BATCH_TOO_LARGE'), { details }), t)).toBe('form.saveTooLarge');
  });

  it('leaves every other failure to its own words', () => {
    expect(saveOutcomeMessage(refused('CONCURRENT_UPDATE'), t)).toBeNull();
    expect(saveOutcomeMessage(new TypeError('Failed to fetch'), t)).toBeNull();
    expect(saveOutcomeMessage(null, t)).toBeNull();
  });
});
