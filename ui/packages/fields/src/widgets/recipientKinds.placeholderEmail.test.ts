/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A recipient is never labelled with a placeholder address (ruling
 * 7828495574: placeholder emails are never shown, for any account).
 *
 * The user kind labels a candidate by `name`, then `full_name`, then `email`.
 * A phone-only person or an AI service account with no name stores
 * `u-<token>@placeholder.invalid`; the label skips it like an empty member and
 * reaches the id. CONTROL: a real address still labels the candidate.
 */

import { describe, it, expect } from 'vitest';
import { RECIPIENT_RECORD_KINDS, recipientCandidateLabel } from './recipientKinds';

const USER = RECIPIENT_RECORD_KINDS.user.labelFields;
const PLACEHOLDER = 'u-abcdefghij2345672345@placeholder.invalid';

describe('recipientCandidateLabel: a placeholder address is never a label', () => {
  it('a nameless user with a placeholder address is labelled by its id', () => {
    expect(recipientCandidateLabel(USER, { id: 'usr_ai', email: PLACEHOLDER })).toBe('usr_ai');
    expect(recipientCandidateLabel(USER, { id: 'usr_ai', email: PLACEHOLDER.toUpperCase() })).toBe('usr_ai');
  });

  it('CONTROL: a nameless user with a real address is labelled by it', () => {
    expect(recipientCandidateLabel(USER, { id: 'usr_9', email: 'ravi@example.com' })).toBe('ravi@example.com');
  });

  it('CONTROL: a named user is labelled by the name, whatever the address', () => {
    expect(recipientCandidateLabel(USER, { id: 'usr_ai', name: 'Invoice Triage Bot', email: PLACEHOLDER })).toBe(
      'Invoice Triage Bot',
    );
  });

  it('the label never carries the placeholder domain, whichever label field holds it', () => {
    expect(recipientCandidateLabel(USER, { id: 'usr_x', name: PLACEHOLDER, email: PLACEHOLDER })).toBe('usr_x');
  });
});
