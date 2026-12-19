---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
'@object-ui/i18n': patch
---

feat(security, runtime): answer "who may do what on this object" in one read, on the security service and the MCP authoring door

Clause-②: yes (widening)
Metadata-protocol: none

`ISecurityService` gains an optional `describeObjectAccess(object, context)`. For one object it lists every permission set in force that grants at least one verb on it on its own, and every position whose holders get a verb through that position alone. Each row says read, create, edit, delete, export and transfer, and the record depth it declares (`readScope`, `writeScope`; `null` means the object's own default record visibility decides). A set row also names the positions that grant it and how many people it reaches, and says when it is a baseline set every member who is not external (or, for `external`, every external member) holds, which those positions and counts do not include; a position row says how many people hold it and which sets grant the access. The rows come from the same computation as `describePositionObjectAccess` and `describeAccessOverview`, the set counts from `describePermissionSetUsage` and the position counts as `describeAccessOverview` reads them, so the three cannot disagree. It admits a holder of `studio.access` or a system caller, tells counts only to a caller who may read the rows they count (`null` otherwise), and throws on a read failure rather than answering "nobody". A switched-off set grants nothing and is not listed; `guest` and `platform_admin` are not listed.

The MCP authoring door (and the in-process registry a host's own assistant uses, `createInProcessAuthoringRegistry`) gains the read tool `describe_object_access` (`object`, optional `userId`, optional `recordId`). It answers from `describeObjectAccess` as the admitted person, on the enforcement context the grant resolver describes for them, so the service's own gates decide; with `userId` or `recordId` it adds that person's own verdict for read, create, update and delete through `explain`, where naming someone else needs the right to manage users. `metadata:write` is not a data grant, so on the MCP door the person's and the record's verdicts and the holder counts are served only when the token's grant also names `data:read`; without it the rows are still served and those parts are named as not read, with the missing scope. A part that is refused, not served by the security service, or fails is listed under `notRead` with its reason instead of being answered as no access; when nothing could be read the call is refused with that reason. An AI assistant can now answer "can sales reps see contracts?" or "who can delete accounts?" in one call instead of reading permission sets one by one.

The new tool's step label is added to every Console locale pack.
