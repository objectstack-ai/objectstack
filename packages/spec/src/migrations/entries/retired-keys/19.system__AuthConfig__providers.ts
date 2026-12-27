// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove: an array of social sign-in providers that no code
// read. `socialProviders` is the record the auth plugin reads. Tombstoned with
// `retiredKey()`. No D2 conversion: host plugin configuration, not a stack
// collection member, not a stored row. D3: `auth-config-providers-array-retired`.
export const entry = 'system/AuthConfig:providers';
