// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Test scaffolding: the slice of better-auth's internal adapter the
 * email-verification code reads and writes (`email-verification-code.ts`),
 * over one Map, its consume included as the vendor's behaves (the row is
 * taken, so a second consume finds nothing).
 *
 * For suites that replace `betterAuth()` with a double: the verification send
 * issues its code through `$context.internalAdapter`, so the double hands one
 * over (`{ handler, api, $context: Promise.resolve({ internalAdapter: … }) }`).
 */

import type { StoredVerification, VerificationStore } from '../email-verification-code.js';

export function memoryVerificationStore(): VerificationStore & { rows: Map<string, StoredVerification> } {
  const rows = new Map<string, StoredVerification>();
  return {
    rows,
    async findVerificationValue(id) {
      return rows.get(id) ?? null;
    },
    async createVerificationValue({ identifier, value, expiresAt }) {
      rows.set(identifier, { value, expiresAt });
      return rows.get(identifier);
    },
    async deleteVerificationByIdentifier(id) {
      rows.delete(id);
    },
    async consumeVerificationValue(id) {
      const row = rows.get(id) ?? null;
      rows.delete(id);
      return row;
    },
  };
}
