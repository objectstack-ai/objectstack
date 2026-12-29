/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record is never titled by a placeholder address (ruling 7828495574:
 * placeholder emails are never shown, for any account).
 *
 * plugin-auth stores `u-<token>@placeholder.invalid` for a user with no real
 * address: a phone-only person, an AI service account. Every rung of the title
 * ladder judges a value through one emptiness rule, so the placeholder test
 * sits there and each rung skips one: the email fallback of an expanded
 * reference, a field the type-aware derivation lands on, a declared name field
 * and a `titleFormat` placeholder. Each case has a real-address CONTROL that
 * still titles the record.
 */

import { describe, it, expect } from 'vitest';
import {
  formatTitleTemplate,
  getRecordDisplayName,
  recordDisplayValueAt,
  referencedRecordTitle,
} from '../record-title';

const PLACEHOLDER = 'u-abcdefghij2345672345@placeholder.invalid';
const REAL = 'ravi@example.com';

describe('record title: a placeholder address is never a title', () => {
  it("an expanded reference's email fallback skips a placeholder", () => {
    const row = { id: 'r1', owner: { id: 'u1', email: PLACEHOLDER } };
    expect(getRecordDisplayName(null, row, { titleField: 'owner' })).toBe('Record #r1');
    expect(referencedRecordTitle(null, { id: 'u1', email: PLACEHOLDER }, 'email')).toBeUndefined();
  });

  it("CONTROL: an expanded reference's real email still names it", () => {
    const row = { id: 'r1', owner: { id: 'u1', email: REAL } };
    expect(getRecordDisplayName(null, row, { titleField: 'owner' })).toBe(REAL);
  });

  it('a derived email field holding a placeholder falls to the id floor', () => {
    const def = { fields: { email: { type: 'email' }, phone: { type: 'phone' } } };
    expect(getRecordDisplayName(def, { id: 'u7', email: PLACEHOLDER })).toBe('Record #u7');
    expect(getRecordDisplayName(def, { id: 'u7', email: PLACEHOLDER.toUpperCase() })).toBe('Record #u7');
  });

  it('CONTROL: a derived email field holding a real address titles the record', () => {
    const def = { fields: { email: { type: 'email' }, phone: { type: 'phone' } } };
    expect(getRecordDisplayName(def, { id: 'u7', email: REAL })).toBe(REAL);
  });

  it('a declared name field holding a placeholder walks on to the next rung', () => {
    const def = { nameField: 'email', fields: { email: { type: 'email' }, full_name: { type: 'text' } } };
    expect(getRecordDisplayName(def, { id: 'u8', email: `  ${PLACEHOLDER} `, full_name: 'Ravi Patel' })).toBe(
      'Ravi Patel',
    );
  });

  it('a titleFormat placeholder holding a placeholder address drops with its separator', () => {
    expect(formatTitleTemplate('{name} - {email}', { name: 'Ada Reviewer', email: PLACEHOLDER })).toBe('Ada Reviewer');
    expect(formatTitleTemplate('{name} - {email}', { name: 'Ada Reviewer', email: REAL })).toBe(
      `Ada Reviewer - ${REAL}`,
    );
  });

  it('the shared emptiness authority calls a placeholder empty, and a real address not', () => {
    expect(recordDisplayValueAt({ email: PLACEHOLDER }, 'email')).toBeUndefined();
    expect(recordDisplayValueAt({ email: REAL }, 'email')).toBe(REAL);
    // Lookalike domains are real addresses, not placeholders.
    expect(recordDisplayValueAt({ email: 'a@placeholder.invalid.example.com' }, 'email')).toBe(
      'a@placeholder.invalid.example.com',
    );
    expect(recordDisplayValueAt({ email: 'a@notplaceholder.invalid' }, 'email')).toBe('a@notplaceholder.invalid');
  });
});
