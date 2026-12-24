---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks)!: an active webhook record with no trigger is refused at save

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the sys_webhook record door's answer to a write that leaves a webhook active with no trigger, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_webhook` record door (Setup's Webhooks page and `/api/v1/data/sys_webhook`). No switch restores the old behaviour.

A webhook record that is active and has no trigger never sends anything: the dispatcher drops it and only the server log says so, while Setup lists it as active. These writes, admitted before, are now refused with `400 VALIDATION_FAILED`, `rule_violation` on `triggers`, by the object's new validation rule `active_webhook_has_trigger`, and store nothing:

- creating an active webhook with no triggers, absent or an empty list, Active left to its default (on) included;
- switching on a webhook that has no trigger;
- clearing the triggers of an active webhook.

The reason names the fix: choose at least one trigger, or switch Active off.

Not refused: a switched-off webhook with no trigger, and a webhook record stored active with no trigger before this release. That one is still read, edited on another key, repaired, switched off and deleted, and the boot's signing-secret migration still updates it. A stored `triggers` value in the older text forms counts as having a trigger when it names one (`create,update`, `["create"]`), and as having none when it names nothing (empty or blank text, `[]`, commas alone). The same answer the metadata doors give a webhook definition.
