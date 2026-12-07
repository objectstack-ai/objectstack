---
'@objectstack/plugin-security': patch
---

fix(security): a Modify All holder deletes the records they own beside an app's own delete rule, as any owner does

Clause-②: no
Metadata-protocol: none

Who sees it: an app that authors a row-level `delete` policy (for example "anyone may delete a closed deal") on an object with an owner column (`owner_id`), and a user who holds Modify All (`modifyAllRecords`) on that object, typically a manager.

- **Holding Modify All no longer takes a delete away from an owner.** Before, beside such a policy a Modify All holder was refused (403) a record assigned to them that someone else entered, while a plain owner in the same position deleted it. Now the Modify All holder deletes the records they own as well, by id and by a predicate (bulk) delete alike, and `security/explain` agrees.
- **Unchanged:** Modify All itself still does not lift an authored delete policy on a business object. Its holder deletes the records the policy admits, the ones they created and the ones they own, and no others: a record of another owner, or one with no owner, stays refused. An object with no owner column keeps the creator rule. Edit (update) is not changed by this release.
