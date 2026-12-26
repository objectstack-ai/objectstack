// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0049 enforce-or-remove: the D3 entry for the retired
// `system/AuthConfig:providers` and its entry shape, `system/AuthProviderConfig`.
// No D2 conversion carries it: the key lives in the options a host hands the auth
// plugin, never in a stack collection or a stored row. No `relevantWhen` for the
// same reason: no question over the stack can judge a plugin's options.
export const entry: SemanticMigration = {
  id: 'auth-config-providers-array-retired',
  surface:
    'the `providers` array in the options a host hands `AuthPlugin` or `AuthManager` (`AuthConfig.providers`), '
    + 'and its entry shape `AuthProviderConfig` / `AuthProviderConfigSchema`',
  replacement:
    '`socialProviders`, a record keyed by the provider id. An entry '
    + '`{ id: \'google\', clientId, clientSecret, scope }` becomes '
    + '`socialProviders: { google: { clientId, clientSecret, scope } }`. For the types, use '
    + '`SocialProviderConfig` / `SocialProviderConfigSchema` from `@objectstack/spec/system`: they describe '
    + 'the whole record, not one entry.',
  reason:
    'Nothing read the array: a configuration that wrote it type-checked, and the sign-in page offered '
    + 'none of the providers it listed. Deleting the key changes nothing. Moving an entry to `socialProviders` '
    + 'does change something: that provider\'s sign-in is switched on. Whether each listed provider is wanted, '
    + 'and whether its client id and secret are still good, is the host\'s to decide. The auth plugin does not '
    + 'refuse the key: the server starts as before and names it once in its log. TypeScript refuses it, and so '
    + 'does a host that parses its own configuration with `AuthConfigSchema`.',
  acceptanceCriteria:
    'No configuration handed to `AuthPlugin` or `AuthManager` carries `providers`, no import names '
    + '`AuthProviderConfig` or `AuthProviderConfigSchema`, and `tsc` passes. The server starts with no '
    + '`AuthConfig.providers` line in its log. Each provider that is wanted has its button on the sign-in page '
    + 'and signs a person in.',
};
