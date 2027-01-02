---
'@objectstack/skills': patch
---

docs(skills): the UI skill says a calendar view's filter may name a field of a related record

Clause-②: no
Metadata-protocol: none

- **List views.** `objectstack-ui` no longer tells an agent that a `calendar` view refuses a `filter` rule such as `account.industry`. A calendar follows the same rule as every other kind of list view: a formula field of the related object and a related object closed to the data API are still refused.
