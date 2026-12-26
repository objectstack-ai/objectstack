---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks): a package's own webhook beside another package's webhook of that name keeps sending after a restart

Clause-②: no
Metadata-protocol: none

A package that saves an outgoing webhook under a name another package already ships kept sending it while the server was up, but stopped after a restart: the event fired and nothing was sent for the saved webhook. The other package's webhook kept sending.

After a restart the webhook reader now also reads the protocol's run-time list of webhooks, the same view connectors and flows read once the server is ready. A package's own webhook that this list serves, but that the boot left out of the package's own slot, counts as that package's webhook again: it is found, its switch is honoured, and it is sent under its own id, as before the restart. It never replaces a webhook the registry already holds, and it is skipped for a package that is not installed or is turned off.

Nothing an author writes changes.
