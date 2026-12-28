---
'@objectstack/plugin-auth': patch
'@objectstack/service-settings': patch
---

fix(plugin-auth): a new organization stores no guessed currency

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** A new organization no longer has a default currency until an
administrator chooses one. A write or a send that needs the default currency
is refused for such an organization until then, where the stored guess let it
through.

Ruling record 8142681234 on objectstack#46460. When an organization was created,
the server wrote `localization.currency` for it, guessed from the creator's
stored language or the creating request's `Accept-Language` (#25495), and did
the same for the Default Organization when its first owner was bound (#25651).
Nobody was asked. Both writes are removed.

What changes for a deployment:

- A new organization starts with `localization.currency` unset (`source:
  'default'`, no value), whatever its creator's language. Amounts whose field
  names no currency show as plain numbers until an administrator saves a
  currency.
- What a caller loses: a write of an amount that is converted into the home
  currency (`currencyConfig.homeAmount`) is refused `ERR_HOME_CURRENCY_UNSET`
  (400) until a currency is chosen, where the stored guess let it through. A
  record without an amount is stored as before, alone and in an import.
- The same holds for a send. A mail template or a flow text whose `currency`
  hole names no code formats in the default currency. For a new organization
  it now fails until a currency is chosen (`TEMPLATE_INVALID` from the mail
  service; a flow text's node refuses the same hole), where the stored guess
  let it render. A hole that names its code is
  unchanged.
- The first-run checklist and the Language & Region page suggest a currency
  and store it only when an administrator confirms it (see the
  `@object-ui/console` changeset of this release).
- Nothing changes for an organization that already has a stored currency, for
  a deployment pinned with `OS_LOCALIZATION_CURRENCY`, or for a host whose own
  `onOrganizationCreated` sets a currency: that callback runs as given.
- A deployment that relied on the guess, with no person to save a currency
  (organizations created through the API only), now has to set it: pin
  `OS_LOCALIZATION_CURRENCY`, write `PUT /api/settings/localization`, or set it
  in the host's `onOrganizationCreated`.
- A hosted (cloud-managed) environment changes like any other: it is not
  pinned, and a new one starts with no currency until someone chooses it. The
  `localization` namespace is not hidden there, so `PUT
  /api/settings/localization` and the Language & Region page serve the
  environment's administrator as elsewhere.

`@objectstack/service-settings`: at boot the home-currency lock rows of all
organizations are read in one statement, not one for each organization.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is that creating an organization no longer writes a guessed localization.currency, so nothing an author wrote needs rewriting and an existing stored currency is left as it is -->
