---
'@objectstack/plugin-approvals': minor
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: semantic

feat(approvals): in an organization with several companies, an approval addressed to a position goes to the holders in the record's company (#44096)

From the second company on, a `position` approver no longer asks every holder in the organization. It asks the holders inside the record's company; with none there, those of the nearest company above, one company at a time; and last those at the top of the group and in its head-office departments. A record with no company, and a record of an object without the `owning_company_id` column, goes to the top of the group at once. A company whose only holders have an assignment outside its `valid_from` and `valid_until` does not stop the search; where no level has a current holder, the first with such a holder is asked. When nobody holds the position at any of these, the step's `onEmptyApprovers` decides, as before. The same holders answer for `expression` approvers resolved as `position`, `fallbackApprovers`, `escalateTo`, `position` decision outputs, hand-offs to a position, and slots that name a position. An organization with one company or none keeps today's approvers.

In `@objectstack/spec` only text changes: the description of `resolveAs` says what a position means with several companies.

**Before you upgrade an organization that has several companies:**

- First write the company into its old records. After you install this version and before its first start, run `os migrate owning-companies` to see the counts, then again with `--apply`. Records created before this version have no company until then, so an approval to a position on any of them goes to the top of the group and its head-office departments. A waiting step that was looked up while its record had no company keeps those approvers after the record gets one.
- Steps that are already waiting on a position's holders are looked up again once, at the first start, and from then on when a second company is added. Holders the record's company does not lead to leave the request and stop reading its record. Approvals already given and slots handed on by hand stay, and whoever handed a slot on is not asked again. The server logs a warning where a slot was handed to a position that nobody holds for the record. A position that nobody holds for the record keeps a `position:<name>` slot, as on a step opened with several companies: a step whose other approvers have all approved waits on it where the `behavior` needs that slot, and their approvals do not stand in for it. Only where everybody the step asks has approved and it waits on nothing else are they asked once more. A step whose entries lead to nobody at all for the record goes to its `fallbackApprovers` under `onEmptyApprovers: 'fallback'`, otherwise to the organization's administrators. That includes `auto_approve` and `fail`: a waiting step is neither approved nor ended by a change to the companies.
- A person on a waiting step keeps their slot when the request does not say which approver entry asked them and no entry names them today. The server logs a warning with the request's id and tries again at the next start and when a company is added, a unit becomes a company or stops being one, or a unit moves; an administrator can reassign the slot.
- Someone who holds a position without a business unit is asked for each unit they are a member of. If they belong to no unit, no approval reaches them through the position: give the assignment a unit, or the person a membership.
- Approver entries that name another organization, on requests still open, are not looked up again. A `position:<name>` slot such an entry left stays open to every holder of the position in the request's organization.
