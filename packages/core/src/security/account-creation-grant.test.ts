// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ACCOUNT_CREATION_GRANT, isAccountCreationGrantFor, markAccountCreationGrant } from './account-creation-grant.js';

describe('the account-creation grant mark', () => {
  it('speaks for the user it names, and for no one else', () => {
    const marked = markAccountCreationGrant({ userId: 'u_admin' }, 'u_new');
    expect(isAccountCreationGrantFor(marked, 'u_new')).toBe(true);
    expect(isAccountCreationGrantFor(marked, 'u_admin')).toBe(false);
    expect(isAccountCreationGrantFor(marked, undefined)).toBe(false);
  });

  it('leaves the context it was given unmarked, and rides a spread of the marked one', () => {
    const context = { userId: 'u_admin' };
    const marked = markAccountCreationGrant(context, 'u_new');
    expect(isAccountCreationGrantFor(context, 'u_new')).toBe(false);
    expect(isAccountCreationGrantFor({ ...marked, isSystem: true }, 'u_new')).toBe(true);
  });

  it('cannot be spelled in JSON: neither a string key nor a serialized mark is read', () => {
    const marked = markAccountCreationGrant({}, 'u_new');
    expect(isAccountCreationGrantFor(JSON.parse(JSON.stringify(marked)), 'u_new')).toBe(false);
    expect(isAccountCreationGrantFor({ [String(ACCOUNT_CREATION_GRANT)]: 'u_new', accountCreationGrant: 'u_new' }, 'u_new')).toBe(false);
  });

  it('an empty or malformed mark or user matches nothing', () => {
    expect(isAccountCreationGrantFor(markAccountCreationGrant({}, ''), '')).toBe(false);
    expect(isAccountCreationGrantFor({ [ACCOUNT_CREATION_GRANT]: true }, 'u_new')).toBe(false);
    for (const none of [undefined, null, 'u_new']) expect(isAccountCreationGrantFor(none, 'u_new')).toBe(false);
  });
});
