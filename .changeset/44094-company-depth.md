---
"@objectstack/spec": minor
"@objectstack/core": minor
"@objectstack/lint": minor
"@objectstack/plugin-security": minor
"@objectstack/plugin-sharing": minor
"@object-ui/app-shell": minor
"@object-ui/i18n": minor
---

**In a group of companies, a permission set can give all records of one company.** The record scopes `readScope` and `writeScope` take the value `company`, "Own company" in Setup and Studio: every record of the companies the person's position covers, whoever owns it. A position in a unit of East covers East and the companies below it; the same position at the group's top unit covers every company, and the records that name none. The group's own records are reached from every company of the group. A department beside the companies has none, so its people hold the position at the top unit.

**Viewing and changing are chosen apart.** A person can read their company's records and change only their own. Changing or deleting by this scope reaches records that have an owner. Who may change a record by this scope may also manage its shares.

**It adds, and takes nothing away.** A person's own records, their other scopes and what is shared with them stay. `org`, View All and Modify All reach the whole group, and an object everybody reads stays that way.

**With fewer than two companies it is the whole organization**, so a permission set may say it before the second company exists. The group's top unit is not counted, and a company that is switched off is. On an object whose records name no company it adds nothing from the second company on.

**Nothing changes for anybody until a permission set uses it.** It needs no enterprise edition. A person who does not hold it causes no additional read.

**For an administrator:** "Explain access" names the companies the scope reaches. A change between "Own company" and a department scope asks for confirmation like any widening, because each reaches records the other does not.

**Moving a record to another company** changes who reaches it for those who hold this scope, and for nobody else. The dialog says so.

**For an author of permission sets:** the publish check warns with `security-company-scope-no-company` where a set gives this scope on an object whose records name no company. A set held by guests is refused with it, since a guest belongs to no company.

**For an author of a service:** `RecordDepth` may carry `companies`, beside `scope`, which is never `company`: a reader that does not know it reaches less and never more. `ISecurityService.resolveWriteScope` never answers `company`; ask `resolveWriteDepth`. A `switch` over `ObjectAccessScope` has one value more.

Clause-②: yes (widening)
Metadata-protocol: added
