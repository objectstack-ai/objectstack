---
'@objectstack/plugin-security': patch
'@objectstack/cloud-connection': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

feat(security)!: an upgrade through the marketplace install door asks the administrator to acknowledge each access adjustment needing review that the upgrade changes

Clause-②: yes (narrowing)
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no authorable key, value or stored row changes and nothing is rewritten; what narrows is that a re-install changing a customer access adjustment of the two review classes is refused until the same request carries the refusal's confirmation token, which a caller sends rather than migrates -->

BREAKING: a re-install through `POST /api/v1/marketplace/install-local` that changes, compared with the installed version, an access adjustment made in this system that needs review (class `orphan_tightening_lost` or `in_force_wider_than_app`) is now refused with `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED` until it is acknowledged. To upgrade, send the same request again with `confirmAccessUpgrade` set to the refusal's `details.findingSet` (`os package install --confirm-access-upgrade <finding-set>`). A token issued before the adjustments changed is refused again with the fresh set.

BREAKING: the same door now refuses, with `409 MANIFEST_CONFLICT` and before any write, an artifact that delivers (as its own id or a `packages[]` member) a package another install holds here: another install record, as its own id or a member of its artifact, this runtime's local code, or an unrecorded install. `details.heldElsewhere` names each package, its holder's `kind` (`install`, `local-code`, `unrecorded` or `unreadable`) and, for an install, its id, and the message gives the remedy for each kind. A package this same artifact registered earlier in the running process, whose install record is gone, is its own and re-installs. A package belongs to one install at a time, so its upgrade is always compared with the version in force. The Console shows this refusal as the door words it, without its local-code tip.

- **Every adjustment is still listed; only the changed ones are asked.** The door keeps listing every standing adjustment of the app's paired `.custom` package (`details.adjustments`, `accessAdjustments`). An adjustment of those two classes is asked when the upgrade makes it new at its cell, or changes its class or the app's value it is judged against. One that reads the same against the installed version is listed with no acknowledgement, and no other class is ever asked. With no installed version to compare, every adjustment of those two classes is asked. A multi-package artifact is read member by member, as the upgrade plan reads it: the pair of every package it carries, each judged against its own body before and after.
- **One confirmation, one token.** The asked adjustments are findings of the existing access upgrade confirmation: they appear in `details.findings` as `kind: 'access-adjustment'`, and the `confirmAccessUpgrade` token covers them with the other findings. The refusal names each one, and names the listed ones that are unchanged and need no acknowledgement.
- **Each listed adjustment of those two classes says which it is.** In `@objectstack/plugin-security`, a listed finding of `AccessUpgradeCheckResult` carries `acknowledgement: { required, key, describe }`, where `key` is a message key of the access upgrade notice in every locale. A read of the adjustment rows that fails now stops the check (`503`) instead of listing `null`.
