---
'@objectstack/plugin-approvals': minor
---

Clause-②: no
Metadata-protocol: semantic

feat(approvals): in an organization with several companies, an approval addressed to a position goes to the holders in the record's company (#44096)

From the second company on, a `position` approver no longer asks every holder in the organization. It asks the holders inside the record's company; with none there, those of the nearest company above, one company at a time; and last those at the top of the group and in its head-office departments. A record with no company, and a record of an object without the `owning_company_id` column, goes to the top of the group at once. When nobody holds the position at any of these, the step's `onEmptyApprovers` decides, as before. The same holders answer for `expression` approvers resolved as `position`, `fallbackApprovers`, `escalateTo`, `position` decision outputs, hand-offs to a position, and slots that name a position. An organization with one company or none keeps today's approvers.

**Before you upgrade an organization that has several companies:**

- Steps that are already waiting on a position's holders are looked up again once, at the first start, and from then on when a second company is added. Holders the record's company does not lead to leave the request and stop reading its record. Approvals already given and slots handed on by hand stay. A step left with nobody goes to its `fallbackApprovers` under `onEmptyApprovers: 'fallback'`, otherwise to the organization's administrators.
- Someone who holds a position without a business unit is asked for each unit they are a member of. If they belong to no unit, no approval reaches them through the position: give the assignment a unit, or the person a membership.
- Approver entries that name another organization, on requests still open, are not looked up again. A `position:<name>` slot such an entry left stays open to every holder of the position in the request's organization.
