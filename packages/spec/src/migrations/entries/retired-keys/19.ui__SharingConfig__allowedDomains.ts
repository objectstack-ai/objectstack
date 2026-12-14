// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove on a form's `sharing.allowedDomains` (maintainer
// ruling 2026-12-11: remove; its never-accepted alias spellings answer with
// the retirement). A public form's visitors are anonymous, so there is no
// email domain to judge. Tombstoned with `retiredKey()` on
// `SharingConfigSchema`. D2: `form-sharing-password-domains-removed`; D3:
// `ui-form-sharing-password-domains-retired`.
export const entry = 'ui/SharingConfig:allowedDomains';
