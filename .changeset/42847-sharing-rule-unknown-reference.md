---
'@objectstack/plugin-sharing': patch
'@objectstack/spec': patch
---

fix(plugin-sharing)!: a sharing rule that names an unknown object, recipient or criteria field is refused when it is saved

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered sharing-rule-unknown-reference-refused, share-link-email-allowlist-object-refused -->

A sharing rule naming something the deployment does not have was saved (`201`), listed as active, and shared nothing. Both save doors now refuse it with `400 VALIDATION_FAILED` and a sentence that names the value: `POST /api/v1/sharing/rules` (`SharingRuleService.defineRule`) and the data door on `sys_sharing_rule`, which Setup's form uses.

**BREAKING** accept-set narrowing of both doors, for callers other than the system context. Refused:

- an object that is not registered
- a `position` no package or environment defines, that is not a membership role and that nobody in the rule's organization holds
- a `team`, `business_unit`, `unit_and_subordinates` or `queue` the rule's organization does not have. A queue a package declares counts for every organization, and so does another organization's team with a member of this one.
- a `field` recipient the object lacks, or one that holds no users
- criteria on a field the object lacks

FROM `{ "object": "crm_deal", "recipientType": "position", "recipientId": "sales-rep", … }` with no position `sales-rep` TO the name that exists, `"recipientId": "sales_rep"`. Fix: name existing things, and create the position, team, business unit or queue before the rule.

A recipient of another organization is answered with the same sentence as one that does not exist. An update is judged only on what it changes, so a rule whose team or field has since gone can still be renamed or switched off. Rules already stored are not changed, and rules a package declares are not judged here.

**BREAKING** `POST /api/v1/share-links` (`ShareLinkService.createLink`) refuses an `emailAllowlist` that is an object, a number or a boolean with `400 VALIDATION_FAILED`. It was dropped, which left an `email` link nobody could open. FROM `"emailAllowlist": { "a": "ann@example.com" }` TO `"emailAllowlist": ["ann@example.com"]`.
