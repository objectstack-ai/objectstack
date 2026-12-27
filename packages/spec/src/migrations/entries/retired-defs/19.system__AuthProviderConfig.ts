// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049: the entry shape of `AuthConfig.providers`, retired in this major. It
// had no other use, and an exported value schema with no consumer reads as a
// capability, so it leaves with the key. D3: `auth-config-providers-array-retired`.
export const entry = 'system/AuthProviderConfig';
