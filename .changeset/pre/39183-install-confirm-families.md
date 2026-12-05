---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): a local install can confirm installation-wide uniques and access findings, and the catalog org card can confirm what its install is stopped for

Clause-②: no
Metadata-protocol: none

A self-hosted runtime's install door stops an install `409` for three decisions, one at a time: uniques the package declares installation-wide under the `isolated` posture (`UNIQUE_SCOPE_CONFIRMATION_REQUIRED`), then an upgrade that would change what access choices made in this system cover (`ACCESS_UPGRADE_CONFIRMATION_REQUIRED`), then an upgrade that renames or retypes stored fields (`SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`). The console confirmed only the last, on the package page; the CLI confirmed all three. An install stopped for either of the first two failed in the console with no way forward.

- **Package page, local Install.** The confirm in front of Install opens again for each of the three refusals in turn, lists that refusal's findings, and says this runtime asks for the confirmation. Uniques and access findings are listed in the runtime's own sentence, the one the CLI prints. Its button (**Confirm rules and install**, **Confirm findings and update**, or **Confirm changes and update**) sends the install again with every confirmation given so far: the listed unique ids as `confirmGlobalUniques`, the access token as `confirmAccessUpgrade`, the schema token as `confirmSchemaUpgrade`. A confirmation is recorded only when the install goes through, so a later refusal's resend still carries the earlier ones. A refusal that lists nothing to confirm says the install cannot be confirmed from the console. Cancelling installs nothing, and opening the confirm again from the page starts over.
- **Catalog org card.** Its Install opens its own confirm for the same refusals and installs again with them confirmed. On a hosted environment the card confirms a schema upgrade, its token sent as `confirm_schema_upgrade`, the one confirmation the tenant-runtime door forwards; a uniques or access refusal there keeps the door's message.

Nothing to migrate.
