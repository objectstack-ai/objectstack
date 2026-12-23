---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): end calendar links with their owner's access

Clause-②: no
Metadata-protocol: none

GHSA-2mc8-pmvm-pwcx. A private calendar subscription link (`sys_calendar_feed`) keeps to the rules its owner's API keys keep to:

- **It serves only while no account-scope authentication policy holds its owner** in the link's organization (required multi-factor sign-in that is not set up). The feed answers the one `404 RESOURCE_NOT_FOUND` every link that does not serve answers. Nothing is deleted: the same link serves again once the owner enrolls. A `credential`-scope posture (an expired password, an administrator's forced change) leaves the link serving, as it leaves an API key working. A policy that cannot be read answers `503`.
- **A directory deactivation ends it.** SCIM `active: false`, and SCIM `DELETE /Users/{id}`, delete every calendar link the user owns, in every organization, beside the revocation of their API keys. A re-activation restores none: the person makes a new link from the view. A deletion that does not finish never fails the SCIM request; it is logged once at `error` with the remedy, and the next SCIM write that leaves the user inactive runs it again.

An administrator's ban keeps the links, which do not serve while it holds, as before.
