---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(marketplace): a hosted install can carry the acknowledgement of an upgrade's access findings

Clause-②: yes (widening)
Metadata-protocol: none

`POST /api/v1/cloud-connection/install` accepts `confirm_access_upgrade` and forwards it to the control plane beside `confirm_schema_upgrade`: the finding set's token from an `ACCESS_UPGRADE_CONFIRMATION_REQUIRED` refusal. A value that is no token (`true`, an empty string, a number) answers 400 `INVALID_REQUEST` and nothing is forwarded. Before, the key was dropped.

The Console's hosted marketplace installs, the package page's dialog and the organization card, now show the access findings such a refusal lists, in the same list and sentences as a self-hosted install, and the button sends their token. A later schema confirmation keeps the access one. They say the control plane asks, in all 11 languages.

`@objectstack/cloud-connection` exports `describeAccessFindings`, the sentences the install-local door writes for those findings, so a host's own install door words them the same way.

An install that no one refuses sends the request it always sent.
