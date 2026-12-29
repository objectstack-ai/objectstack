/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */
import { describe, it, expect } from 'vitest';
import { identityRowErrorMessage, rowResultField } from './importIdentityRowErrors';

const t = (key: string) => `<${key}>`;

describe('importIdentityRowErrors', () => {
  it('reads every identity code off its own key', () => {
    expect(['INVALID_EMAIL', 'INVALID_PHONE', 'NO_IDENTITY', 'PHONE_NOT_ENABLED', 'INVITE_REQUIRES_EMAIL', 'EMAIL_SERVICE_REQUIRED', 'USER_ALREADY_EXISTS']
      .map((code) => identityRowErrorMessage(code, t))).toEqual([
      '<grid.import.invalidEmail>', '<grid.import.invalidPhone>', '<grid.import.identityMissing>',
      '<grid.import.phoneNotEnabled>', '<grid.import.inviteNeedsEmail>', '<grid.import.inviteNeedsMailService>',
      '<grid.import.userExists>',
    ]);
  });

  it('leaves any other code, and none, to the caller', () => {
    expect(identityRowErrorMessage('IMPORT_ROW_FAILED', t)).toBeUndefined();
    expect(identityRowErrorMessage(undefined, t)).toBeUndefined();
  });

  it('names the column a code refuses, and keeps a field the result names itself', () => {
    expect(rowResultField({ code: 'INVALID_EMAIL' })).toBe('email');
    expect(rowResultField({ code: 'INVALID_PHONE' })).toBe('phone_number');
    expect(rowResultField({ code: 'NO_IDENTITY' })).toBeUndefined();
    expect(rowResultField({ code: 'USER_ALREADY_EXISTS', field: 'phone_number' })).toBe('phone_number');
  });
});
