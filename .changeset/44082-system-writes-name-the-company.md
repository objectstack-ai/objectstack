---
"@objectstack/core": patch
"@objectstack/objectql": patch
"@objectstack/service-automation": patch
---

**A record that a flow, a hook or a seed creates names its company too.** Until now `owning_company_id` was filled for a person's, an API caller's and an action's create; a record the system created kept an empty column unless the write named a company. This replaces the words "other system writes store what they send" in this release's note on the new column.

**What a system create stores now.** On an object whose records have a user owner, in an organization with a business unit of kind Company, the first of these that gives an answer: the company the write names; the source document's (`owningCompany.inheritFrom`); for a master-detail detail that declares no list, its master's; the company of the record that set off the flow or the hook; the company of the owner, or of the acting person where the record has no owner; else empty. The record that set it off is asked only for a flow with `runAs: 'system'` and for the hooks of an app. It is never an item of a `map` step, and a hook with `batch: true` has one only when it runs for a single record. A flow that runs as the person who started it, and an action's own code, create as that person, as before.

**What stays the same.** An update never fills the column, so a record that is already stored without a company keeps none, a seed loaded before the business units among them. Access can depend on the column: the record scope `company`, a default visibility that says own company, a sharing rule with `withinRecordCompany`, and a condition you write on the column go by the company that is stored here. In an organization with no business unit of kind Company nothing is written, and each create costs one read of the units.

**New in `@objectstack/core`:** `withTriggeringRecord`, `triggeringRecordOf` and `TRIGGERING_RECORD`, the record an automation runs for on the context of its writes. No request can set it.

Clause-②: yes (widening)
Metadata-protocol: none
