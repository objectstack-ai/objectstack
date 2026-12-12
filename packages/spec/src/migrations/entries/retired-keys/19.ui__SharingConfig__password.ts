// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove on a form's `sharing.password` (maintainer ruling
// 2026-12-11: remove). A public form is served to an anonymous caller, and a
// password on a shared record is a share link's. Tombstoned with
// `retiredKey()` on `SharingConfigSchema`, which both the form view and the
// `form` item carry. D2: `form-sharing-password-domains-removed`; D3:
// `ui-form-sharing-password-domains-retired`.
export const entry = 'ui/SharingConfig:password';
