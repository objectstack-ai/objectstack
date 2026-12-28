---
"@objectstack/spec": minor
"@objectstack/core": minor
"@objectstack/lint": minor
"@objectstack/objectql": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
"@objectstack/plugin-security": minor
"@objectstack/plugin-sharing": minor
"@object-ui/app-shell": minor
---

Clause-②: yes (widening)
Metadata-protocol: added

**In a group of companies, an object's default visibility can say "own company", for reading and for editing apart.** `sharingModel` takes three more values:

- `public_read_company_write`: everybody reads, and the people of the record's company edit. For what the group has in common, such as customers.
- `company_read`: the people of the record's company read, and the owner edits. For a company's own business, such as quotes.
- `company_read_write`: the people of the record's company read and edit.

**Whose company.** A record is its company's by the company it is marked with, and a person belongs to the companies of every business unit they are a member of; the positions they hold do not count here. A record marked with the group itself is reached by the people of every company in it. A record marked with no company, and a person in no business unit, get nothing by it. Neither do external members and guests.

**With fewer than two companies "own company" is everyone**, so an app may declare it before the second company exists. One exception: an agent acting for a person changes then what it changes on a `private` object, not every record as under `public_read_write`.

**Editing is updating.** Deleting, giving the record to another owner and managing its shares stay with the owner and with those a permission set gives that right. `allowTransfer` does not change that for a colleague: they are refused, as on a `private` object, unless the record is theirs or they may edit it by another right, such as an edit share. Moving the record to another queue or another company needs the same grant and is refused the same way. With fewer than two companies `allowTransfer` works as under `public_read_write`.

**Nothing changes for an object that does not use the values,** and none of its requests reads anything more.

**Where it is set.** In an object's own source, and for an installed app's object through `PUT /api/v1/security/object-default-visibility/OBJECT`. The Setup and Studio pages do not offer the values yet, and name an object that has one as "private"; that follows in a later change of this version. So does the preview of who a change affects: until then `POST /api/v1/security/access-impact` refuses a change from or to one of the values (`400 VALIDATION_ERROR`, reason `company_not_previewed`). A value is refused, where the object is declared and where it is saved, on an object whose records name no company: one without a user owner, a detail that follows its master, a table the platform does not store.

**"Wider" is judged for reading and for editing apart.** A value that lets more people edit asks for the confirmation and the note, also where fewer people read. From `public_read` to `company_read_write` is such a change.

**For an author of code that reads `sharingModel`:** ask `defaultVisibilityOf(object)` or `splitSharingModel(value)` from `@objectstack/spec/data`, and compare two values with `widensDefaultVisibility(from, to)`. `CUSTOM_SHARING_MODELS` has six values and is no order of width. A `switch` over the values has three more cases.
