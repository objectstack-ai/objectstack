---
'@objectstack/runtime': patch
---

feat(security): the access adjustment findings door lists the permission sets an app upgrade added to a position the organization adjusted

Clause-②: yes — the read door's answer gains a key (`planOnlyVendorAddedSets`) and a finding class it did not list before (`vendor_added_set`)
Metadata-protocol: none

- **`GET /api/v1/security/access-adjustment-findings` now lists S32.** When a marketplace upgrade of an app added a permission set to a position the organization adjusted, the door lists it as an information line (`class: 'vendor_added_set'`, the position, the app and the `set`, `requiresAcknowledgement: false`), the same line the boot report gives after the upgrade. It is read from the record the marketplace install door keeps for the app's last install, and stays until the app's next install replaces it. A recorded set for a position the organization no longer adjusts is not listed.
- **Apps loaded from code are named.** An app with an adjusted position that the install door never installed has no such record, so only its upgrade plan lists these sets; the answer names it in `planOnlyVendorAddedSets` (present only when not empty).
- An install record that is registered but cannot be read refuses the read with `503`, as an unreadable adjustment row already does: it is never read as "the app added nothing".
