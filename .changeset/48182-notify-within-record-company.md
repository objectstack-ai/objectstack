---
'@objectstack/spec': minor
'@objectstack/service-messaging': minor
'@objectstack/service-automation': minor
'@objectstack/plugin-sharing': minor
'@object-ui/app-shell': patch
---

feat(service-automation): a notification to a position can stay within the company of the record

Clause-②: yes (widening)
Metadata-protocol: added

In a group of companies, a `notify` step with a `position:NAME` recipient told the holders of the position in every company. With `withinRecordCompany: true` on the step, only the holders whose post is in the company of the record, in one of its departments or above it are told, the same people a sharing rule with that option shares the record with.

- The record is the one `sourceObject` and `sourceId` name, else the one that started the run. When there is none, or it no longer exists, the step fails and sends nothing.
- A record marked with no company tells the holders at the top of the group. Somebody with two such posts gets one message. With fewer than two companies the key changes nothing.
- The key is refused beside a recipient that is not a position. The flow designer offers it as **Only within the record's company**.
- Without `@objectstack/plugin-sharing` a step with the key reaches nobody, and the server log says so. A step without the key works as before.

For code: `EmitInput` takes an optional `positionsWithinCompany`, and `MessagingServiceContext` and `RecipientResolverOptions` an optional `getPositionCompanyHolders`. `@objectstack/spec/contracts` exports `POSITION_COMPANY_HOLDERS_SERVICE` and its contract.
