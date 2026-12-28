---
'@objectstack/plugin-auth': patch
'@objectstack/service-settings': patch
---

fix(plugin-auth): a new organization stores no guessed currency

Clause-②: yes (narrowing)
Metadata-protocol: none

Ruling record 8142681234 on objectstack#46460. When an organization was created,
the server wrote `localization.currency` for it, guessed from the creator's
stored language or the creating request's `Accept-Language` (#25495), and did
the same for the Default Organization when its first owner was bound (#25651).
Nobody was asked. Both writes are removed.

What changes for a deployment:

- A new organization starts with `localization.currency` unset (`source:
  'default'`, no value), whatever its creator's language. Amounts whose field
  names no currency show as plain numbers until an administrator saves a
  currency. The first-run checklist and Setup → Language & Region offer the
  browser region's currency, as before, and store it only on Save.
- Nothing changes for an organization that already has a stored currency, for
  a deployment pinned with `OS_LOCALIZATION_CURRENCY`, or for a host whose own
  `onOrganizationCreated` sets a currency: that callback runs as given.
- A deployment that relied on the guess, with no person to save a currency
  (organizations created through the API only), now has to set it: pin
  `OS_LOCALIZATION_CURRENCY`, write `PUT /api/settings/localization`, or set it
  in the host's `onOrganizationCreated`.
- On a hosted (cloud-managed) process the `localization` namespace is not
  hidden, so `PUT /api/settings/localization` and the Language & Region page
  serve the organization's administrator there as elsewhere.

`@objectstack/service-settings`: at boot the home-currency lock rows of all
organizations are read in one statement, not one for each organization.
